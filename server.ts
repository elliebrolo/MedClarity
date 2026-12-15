import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { analyzeInteractions } from './server/checker.ts';
import {
  addDiaryNote,
  addMedication,
  addSymptom,
  bookPharmacyAppointment,
  connectPharmacyProfile,
  createDatabase,
  createPharmacistMessage,
  deleteDiaryNote,
  deleteMedication,
  deleteSymptom,
  getProfileBundle,
  listProfiles,
  PoolExhaustedError,
  recordReminderEvent,
  saveCheckRecord,
  setAllRemindersEnabled,
  simulatePharmacistReply,
  updateMedication,
  updateProfilePreferences,
  upsertDoseLog,
  ValidationError,
} from './server/db.ts';
import { generateDiarySummary } from './server/diarySummary.ts';
import { fetchMedicationImage } from './server/openfda.ts';
import { extractItemsFromPhoto } from './server/scanner.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp(dbPath?: string) {
  const app = express();
  const db = createDatabase(dbPath);

  app.use(express.json({ limit: '15mb' }));
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err && typeof err === 'object' && 'type' in err) {
        const errType = (err as { type?: string }).type;
        if (errType === 'entity.too.large') {
          return res.status(413).json({
            error: 'That photo is too large. Please try a smaller or closer picture.',
          });
        }
        if (errType === 'entity.parse.failed') {
          return res.status(400).json({ error: 'Invalid request body.' });
        }
      }
      return next(err);
    }
  );

  const handleError = (res: express.Response, err: unknown) => {
    if (err instanceof PoolExhaustedError) {
      return res.status(409).json({ error: err.message, code: 'POOL_EXHAUSTED' });
    }
    if (err instanceof ValidationError) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    if (err instanceof z.ZodError) {
      return res.status(400).json({
        error: err.issues[0]?.message || 'Please check your input and try again.',
      });
    }
    console.error('[MedClarity API Error]', err);
    const status = (err as { status?: number })?.status;
    const message = err instanceof Error ? err.message : '';
    if (status === 402 || /prepayment credits are depleted/i.test(message)) {
      return res.status(402).json({
        error:
          'Unable to generate the AI summary because the project Gemini API credits are depleted. Please check your API key or billing in Settings > Secrets.',
      });
    }
    if (status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(message)) {
      return res.status(403).json({
        error:
          'Unable to reach the Gemini API with the configured key. Please check your API key in Settings > Secrets.',
      });
    }
    if (status === 429) {
      return res.status(429).json({
        error:
          'The AI service reached its current quota limit. Please try again shortly or check your API key quota in Settings > Secrets.',
      });
    }
    return res.status(500).json({
      error:
        message || 'Something went wrong on the server. Please try again.',
    });
  };

  // --- Profiles & Atomic Pharmacy Onboarding ---
  app.get('/api/profiles', (_req, res) => {
    try {
      res.json(listProfiles(db));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/profiles/connect-pharmacy', (req, res) => {
    try {
      const body = z
        .object({ idempotencyKey: z.string().min(4).max(128) })
        .parse(req.body);
      const bundle = connectPharmacyProfile(db, body.idempotencyKey);
      res.status(201).json(bundle);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/profiles/:profileId', (req, res) => {
    try {
      res.json(getProfileBundle(db, req.params.profileId));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.patch('/api/profiles/:profileId/preferences', (req, res) => {
    try {
      const body = z
        .object({
          breakfastTime: z.string().max(16).optional(),
          lunchTime: z.string().max(16).optional(),
          dinnerTime: z.string().max(16).optional(),
          bedtime: z.string().max(16).optional(),
          habitsNotes: z.string().max(500).optional(),
        })
        .parse(req.body);
      const profile = updateProfilePreferences(db, req.params.profileId, body);
      res.json({ profile });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/profiles/:profileId/reminders/set-all', (req, res) => {
    try {
      const body = z
        .object({ enabled: z.boolean().default(true) })
        .parse(req.body ?? {});
      const result = setAllRemindersEnabled(db, req.params.profileId, body.enabled);
      res.json({
        ...result,
        bundle: getProfileBundle(db, req.params.profileId),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  // --- Medications ---
  app.post('/api/profiles/:profileId/medications', (req, res) => {
    try {
      const body = z
        .object({
          name: z.string().min(1).max(120),
          genericName: z.string().max(120).optional(),
          strength: z.string().max(60).optional(),
          directions: z.string().max(400).optional(),
          recordedPurpose: z.string().max(300).optional(),
          scheduledTimes: z.array(z.string()).max(6).optional(),
          timingNotes: z.string().max(300).optional(),
        })
        .parse(req.body);
      const medication = addMedication(db, req.params.profileId, body);
      res.status(201).json({
        medication,
        bundle: getProfileBundle(db, req.params.profileId),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.patch('/api/profiles/:profileId/medications/:medId', (req, res) => {
    try {
      const body = z
        .object({
          name: z.string().min(1).max(120).optional(),
          strength: z.string().max(60).optional(),
          directions: z.string().max(400).optional(),
          recordedPurpose: z.string().max(300).optional(),
          scheduledTimes: z.array(z.string()).max(6).optional(),
          timingNotes: z.string().max(300).optional(),
          reminderEnabled: z.boolean().optional(),
        })
        .parse(req.body);
      const medication = updateMedication(
        db,
        req.params.profileId,
        req.params.medId,
        body
      );
      res.json({
        medication,
        bundle: getProfileBundle(db, req.params.profileId),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/profiles/:profileId/medications/:medId', (req, res) => {
    try {
      deleteMedication(db, req.params.profileId, req.params.medId);
      res.json({ bundle: getProfileBundle(db, req.params.profileId) });
    } catch (err) {
      handleError(res, err);
    }
  });

  // --- Reminder Events & Dose Logs ---
  app.post('/api/profiles/:profileId/reminder-events', (req, res) => {
    try {
      const body = z
        .object({
          clientEventKey: z.string().min(4).max(160),
          medicationId: z.string().min(1),
          scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          scheduledTime: z.string().regex(/^\d{2}:\d{2}$/),
          eventType: z.enum(['snoozed', 'dismissed', 'marked_taken']),
          occurredAt: z.string().min(10).max(40),
          takenAt: z.string().nullable().optional(),
          snoozeUntil: z.string().nullable().optional(),
          clientToday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          isPreview: z.boolean().optional(),
        })
        .parse(req.body);

      const result = recordReminderEvent(db, req.params.profileId, body);
      res.status(result.deduplicated ? 200 : 201).json({
        ...result,
        bundle: getProfileBundle(db, req.params.profileId),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.put('/api/profiles/:profileId/dose-logs', (req, res) => {
    try {
      const body = z
        .object({
          medicationId: z.string().min(1),
          scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          scheduledTime: z.string().regex(/^\d{2}:\d{2}$/),
          status: z.enum(['not_recorded', 'taken', 'missed', 'taken_late']),
          takenAt: z.string().nullable().optional(),
          reason: z.string().max(120).optional(),
          note: z.string().max(400).optional(),
          clientToday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        })
        .parse(req.body);

      const doseLog = upsertDoseLog(db, req.params.profileId, body);
      res.json({
        doseLog,
        bundle: getProfileBundle(db, req.params.profileId),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  // --- Symptoms ---
  app.post('/api/profiles/:profileId/symptoms', (req, res) => {
    try {
      const body = z
        .object({
          logDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          description: z.string().min(1).max(1000),
          onsetTime: z.string().max(40).default('Not sure'),
          severity: z.enum(['Mild', 'Moderate', 'Severe']),
          dailyImpact: z.enum(['Not at all', 'A little', 'Quite a bit', 'A lot']),
          ongoing: z.enum(['Yes', 'No', 'Comes and goes']),
          clientToday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        })
        .parse(req.body);

      const symptom = addSymptom(db, req.params.profileId, body);
      res.status(201).json({
        symptom,
        bundle: getProfileBundle(db, req.params.profileId),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/profiles/:profileId/symptoms/:symptomId', (req, res) => {
    try {
      deleteSymptom(db, req.params.profileId, req.params.symptomId);
      res.json({ bundle: getProfileBundle(db, req.params.profileId) });
    } catch (err) {
      handleError(res, err);
    }
  });

  // --- Diary Notes ---
  app.post('/api/profiles/:profileId/diary-notes', (req, res) => {
    try {
      const body = z
        .object({
          logDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          content: z.string().min(1).max(2000),
          loggedTime: z.string().max(40).optional().default(''),
          clientToday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        })
        .parse(req.body);

      const diaryNote = addDiaryNote(db, req.params.profileId, body);
      res.status(201).json({
        diaryNote,
        bundle: getProfileBundle(db, req.params.profileId),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/profiles/:profileId/diary-notes/:noteId', (req, res) => {
    try {
      deleteDiaryNote(db, req.params.profileId, req.params.noteId);
      res.json({ bundle: getProfileBundle(db, req.params.profileId) });
    } catch (err) {
      handleError(res, err);
    }
  });

  // --- Period Follow-up Diary Summary ---
  app.post('/api/diary/summarize', async (req, res) => {
    try {
      const body = z
        .object({
          profileId: z.string().min(1),
          periodLabel: z.string().min(1).max(60),
          startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        })
        .parse(req.body);

      const bundle = getProfileBundle(db, body.profileId);
      const summary = await generateDiarySummary({
        patientName: bundle.profile.name,
        diagnoses: bundle.profile.diagnoses,
        periodLabel: body.periodLabel,
        startDate: body.startDate,
        endDate: body.endDate,
        medications: bundle.medications,
        symptoms: bundle.symptoms,
        diaryNotes: bundle.diaryNotes,
        doseLogs: bundle.doseLogs,
        reminderEvents: bundle.reminderEvents,
      });
      res.json(summary);
    } catch (err) {
      handleError(res, err);
    }
  });

  // --- Content-Verified Interaction Checker ---
  app.post('/api/interactions/analyze', async (req, res) => {
    try {
      const body = z
        .object({
          profileId: z.string().min(1),
          queryItems: z.array(z.string().min(1).max(120)).min(1).max(10),
          checkDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        })
        .parse(req.body);

      const bundle = getProfileBundle(db, body.profileId);
      const result = await analyzeInteractions({
        activeMedications: bundle.medications,
        queryItems: body.queryItems,
      });

      const savedCheck = saveCheckRecord(
        db,
        body.profileId,
        body.checkDate ?? new Date().toISOString().slice(0, 10),
        body.queryItems,
        result
      );

      res.json({
        check: savedCheck,
        result,
        bundle: getProfileBundle(db, body.profileId),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  // --- Official Medication Reference Images (DailyMed & openFDA) ---
  app.get('/api/medications/image', async (req, res) => {
    try {
      const query = z
        .object({
          name: z.string().min(1).max(120),
          strength: z.string().max(60).optional().default(''),
        })
        .parse({
          name: typeof req.query.name === 'string' ? req.query.name : '',
          strength: typeof req.query.strength === 'string' ? req.query.strength : '',
        });

      const img = await fetchMedicationImage(query.name, query.strength);
      res.json(img);
    } catch (err) {
      handleError(res, err);
    }
  });

  // --- Transient Multimodal Photo Scanner ---
  app.post('/api/scan/extract', async (req, res) => {
    try {
      const body = z
        .object({
          imageBase64: z.string().min(20),
          mimeType: z.string().min(5).max(40),
        })
        .parse(req.body);

      const extracted = await extractItemsFromPhoto(body);
      res.json(extracted);
    } catch (err) {
      handleError(res, err);
    }
  });

  // --- Simulated Pharmacist Follow-up & Visits ---
  app.post('/api/profiles/:profileId/messages', (req, res) => {
    try {
      const body = z
        .object({
          subject: z.string().max(120).default('Medication question'),
          body: z.string().min(1).max(2000),
          attachedSummary: z.string().max(4000).nullable().optional(),
        })
        .parse(req.body);

      const message = createPharmacistMessage(db, req.params.profileId, body);
      res.status(201).json({
        message,
        confirmationTitle: message.attachedSummary
          ? 'Message and summary sent'
          : 'Message sent',
        bundle: getProfileBundle(db, req.params.profileId),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/profiles/:profileId/messages/:messageId/simulate-reply', (req, res) => {
    try {
      const message = simulatePharmacistReply(
        db,
        req.params.profileId,
        req.params.messageId
      );
      res.json({
        message,
        bundle: getProfileBundle(db, req.params.profileId),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/profiles/:profileId/appointments', (req, res) => {
    try {
      const body = z
        .object({
          appointmentType: z.string().min(1).max(120),
          requestedDate: z.string().min(4).max(40),
          requestedTime: z.string().min(3).max(40),
          notes: z.string().max(500).optional(),
        })
        .parse(req.body);

      const appointment = bookPharmacyAppointment(db, req.params.profileId, body);
      res.status(201).json({
        appointment,
        bundle: getProfileBundle(db, req.params.profileId),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  return { app, db };
}

async function startServer() {
  const { app } = createApp();
  const PORT = Number(process.env.PORT || 3000);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MedClarity server listening on http://0.0.0.0:${PORT}`);
  });
}

// Start server only when executed directly (not when imported by unit tests)
const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Failed to start MedClarity server:', err);
    process.exit(1);
  });
}
