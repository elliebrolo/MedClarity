import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  CheckRecord,
  ConsultationNote,
  DiaryNote,
  DoseLog,
  DoseLogSource,
  DoseStatus,
  InteractionAnalysisResult,
  Medication,
  MedicationProvenance,
  PatientProfile,
  PharmacistMessage,
  PharmacyAppointment,
  ProfileBundle,
  ReminderEvent,
  ReminderEventType,
  SymptomEntry,
  SymptomImpact,
  SymptomOngoing,
  SymptomSeverity,
} from '../shared/types.ts';
import { getAiExecutionMode } from './agentConfig.ts';
import {
  enqueueAgentEventInTx,
  initAgentTables,
  invalidateProfileInteractionCache,
  listAgentFollowUps,
  listAvailableGroceries,
  listConfirmedMeals,
  listGroceryReceipts,
  listPatientMemories,
  migrateProfileRoutineMemories,
  parseAllergiesJson,
  parseStringArrayJson,
} from './agentDb.ts';
import { buildPharmacySchedule } from './schedule.ts';
import {
  buildJaneDoe14DayDosePlans,
  JANE_DOE_14_DAY_CHECKS,
  JANE_DOE_14_DAY_DIARY_NOTES,
  JANE_DOE_14_DAY_SYMPTOMS,
  JANE_DOE_EXTRA_CONSULTATION_NOTES,
  JANE_DOE_PROFILE,
  SYNTHETIC_TEMPLATES,
} from './templates.ts';

export class PoolExhaustedError extends Error {
  constructor() {
    super('No new demo profiles are available right now.');
    this.name = 'PoolExhaustedError';
  }
}

export class ValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = statusCode;
  }
}

export function formatLocalDateOffset(daysAgo: number, baseDate = new Date()): string {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
  d.setDate(d.getDate() - daysAgo);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isValidLocalDate(dateStr: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
}

export function assertNotFutureDate(targetDate: string, clientToday?: string): void {
  if (!isValidLocalDate(targetDate)) {
    throw new ValidationError('Please choose a valid date.');
  }
  const referenceToday =
    clientToday && isValidLocalDate(clientToday)
      ? clientToday
      : formatLocalDateOffset(0);
  if (targetDate > referenceToday) {
    throw new ValidationError('You cannot log symptoms or doses for a future date.');
  }
}

export function createDatabase(dbPath?: string): Database.Database {
  const resolved = dbPath ?? path.resolve(process.cwd(), 'data', 'medclarity.db');
  if (resolved !== ':memory:') {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  }
  const db = new Database(resolved);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  db.exec(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS template_allocations (
      template_id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL UNIQUE,
      allocated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      idempotency_key TEXT UNIQUE,
      template_id TEXT UNIQUE,
      is_default_demo INTEGER NOT NULL DEFAULT 0,
      name TEXT NOT NULL,
      age INTEGER,
      routine_summary TEXT NOT NULL,
      diagnoses_json TEXT NOT NULL DEFAULT '[]',
      condition_summary TEXT NOT NULL DEFAULT '',
      pharmacy_name TEXT NOT NULL,
      pharmacy_phone TEXT NOT NULL,
      breakfast_time TEXT NOT NULL DEFAULT '08:00',
      lunch_time TEXT NOT NULL DEFAULT '12:00',
      dinner_time TEXT NOT NULL DEFAULT '18:00',
      bedtime TEXT NOT NULL DEFAULT '21:30',
      habits_notes TEXT NOT NULL DEFAULT '',
      reminders_enabled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS medications (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      generic_name TEXT NOT NULL,
      strength TEXT NOT NULL DEFAULT '',
      directions TEXT NOT NULL DEFAULT '',
      recorded_purpose TEXT NOT NULL DEFAULT '',
      scheduled_times_json TEXT NOT NULL DEFAULT '[]',
      timing_notes TEXT NOT NULL DEFAULT '',
      provenance TEXT NOT NULL DEFAULT 'patient_entered',
      reminder_enabled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS symptoms (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      log_date TEXT NOT NULL,
      description TEXT NOT NULL,
      onset_time TEXT NOT NULL DEFAULT 'Not sure',
      severity TEXT NOT NULL,
      daily_impact TEXT NOT NULL,
      ongoing TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS diary_notes (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      log_date TEXT NOT NULL,
      content TEXT NOT NULL,
      logged_time TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dose_logs (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      medication_id TEXT NOT NULL REFERENCES medications(id) ON DELETE CASCADE,
      scheduled_date TEXT NOT NULL,
      scheduled_time TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'not_recorded',
      source TEXT NOT NULL DEFAULT 'manual',
      taken_at TEXT,
      reason TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE(profile_id, medication_id, scheduled_date, scheduled_time)
    );

    CREATE TABLE IF NOT EXISTS reminder_events (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      client_event_key TEXT NOT NULL,
      medication_id TEXT NOT NULL REFERENCES medications(id) ON DELETE CASCADE,
      scheduled_date TEXT NOT NULL,
      scheduled_time TEXT NOT NULL,
      event_type TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      snooze_until TEXT,
      UNIQUE(profile_id, client_event_key)
    );

    CREATE TABLE IF NOT EXISTS checks (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      check_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      query_items_json TEXT NOT NULL,
      overall_outcome TEXT NOT NULL,
      summary_headline TEXT NOT NULL,
      summary_action TEXT NOT NULL,
      result_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      note_date TEXT NOT NULL,
      pharmacist_name TEXT NOT NULL,
      pharmacy_name TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      full_text TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pharmacist_messages (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      attached_summary TEXT,
      status TEXT NOT NULL DEFAULT 'awaiting_review',
      created_at TEXT NOT NULL,
      replied_at TEXT,
      reply_body TEXT,
      reply_pharmacist_name TEXT
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      appointment_type TEXT NOT NULL,
      requested_date TEXT NOT NULL,
      requested_time TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Confirmed (demo)',
      created_at TEXT NOT NULL
    );
  `);

  ensureSchemaMigrations(db);
  seedJaneDoeOnce(db);
  seedJaneDoeDiaryNotesOnce(db);
  seedJaneDoeExtraConsultationNotesOnce(db);
  db.prepare(
    `UPDATE medications
     SET directions = REPLACE(directions, ' by mouth', '')
     WHERE directions LIKE '% by mouth%'`
  ).run();
  db.prepare(
    `UPDATE medications
     SET directions = 'Take 1 tablet with lunch.'
     WHERE directions LIKE '%also lists morning%'`
  ).run();
  db.prepare(
    `UPDATE notes
     SET full_text = 'Met with Jane Doe to review all six daily medications. Confirmed levothyroxine 50 mcg is taken at 7:00 am with plain water before breakfast at 8:00 am and calcium citrate + D3 is taken at 12:00 pm with lunch (at least 4 hours after levothyroxine). Reinforced keeping leafy greens consistent week-to-week for warfarin 5 mg and avoiding large amounts of grapefruit juice with atorvastatin 20 mg.'
     WHERE full_text LIKE '%older prescription sticker still mentions taking calcium in the morning%'`
  ).run();
  backfillExplicitTemplateDiagnoses(db);
  initAgentTables(db);
  return db;
}

function ensureSchemaMigrations(db: Database.Database): void {
  const profileCols = new Set(
    (db.prepare(`PRAGMA table_info(profiles)`).all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!profileCols.has('diagnoses_json')) {
    db.exec(`ALTER TABLE profiles ADD COLUMN diagnoses_json TEXT NOT NULL DEFAULT '[]'`);
  }
  if (!profileCols.has('condition_summary')) {
    db.exec(`ALTER TABLE profiles ADD COLUMN condition_summary TEXT NOT NULL DEFAULT ''`);
  }

  const medCols = new Set(
    (db.prepare(`PRAGMA table_info(medications)`).all() as Array<{ name: string }>).map(
      (c) => c.name
    )
  );
  if (!medCols.has('recorded_purpose')) {
    db.exec(`ALTER TABLE medications ADD COLUMN recorded_purpose TEXT NOT NULL DEFAULT ''`);
  }
}

/**
 * Populates explicitly recorded diagnoses, condition summaries, and medication purposes
 * from the immutable synthetic patient templates onto already-seeded rows without ever
 * inferring diagnoses from medication names.
 */
function backfillExplicitTemplateDiagnoses(db: Database.Database): void {
  const templateMap = new Map(SYNTHETIC_TEMPLATES.map((t) => [t.templateId, t]));
  const profiles = db
    .prepare(`SELECT id, template_id, is_default_demo, diagnoses_json, condition_summary FROM profiles`)
    .all() as Array<{
    id: string;
    template_id: string | null;
    is_default_demo: number;
    diagnoses_json: string;
    condition_summary: string;
  }>;

  const updateProfile = db.prepare(
    `UPDATE profiles SET diagnoses_json = ?, condition_summary = ? WHERE id = ?`
  );
  const updateMedPurpose = db.prepare(
    `UPDATE medications SET recorded_purpose = ?
     WHERE profile_id = ? AND name = ? AND provenance = 'imported_pharmacy' AND recorded_purpose = ''`
  );

  for (const p of profiles) {
    const tpl =
      p.is_default_demo === 1
        ? JANE_DOE_PROFILE
        : p.template_id
        ? templateMap.get(p.template_id)
        : undefined;
    if (!tpl) continue;

    if (!p.condition_summary || p.diagnoses_json === '[]') {
      updateProfile.run(JSON.stringify(tpl.diagnoses), tpl.conditionSummary, p.id);
    }
    for (const m of tpl.medications) {
      updateMedPurpose.run(m.recordedPurpose, p.id, m.name);
    }
  }
}

/**
 * Seeds Jane Doe and her exclusive 14-day medication diary & reminder history ONCE.
 * Protected by app_meta ('jane_doe_seeded_v1') inside BEGIN IMMEDIATE so refreshes,
 * restarts, and user edits/deletions never duplicate entries or overwrite user changes.
 */
export function seedJaneDoeOnce(db: Database.Database, baseDate = new Date()): void {
  const txn = db.transaction(() => {
    const existing = db
      .prepare(`SELECT value FROM app_meta WHERE key = 'jane_doe_seeded_v1'`)
      .get() as { value: string } | undefined;
    if (existing?.value === '1') {
      return;
    }

    const profileId = 'profile_jane_doe';
    const nowIso = baseDate.toISOString();

    db.prepare(
      `INSERT INTO profiles (
        id, idempotency_key, template_id, is_default_demo, name, age,
        routine_summary, diagnoses_json, condition_summary, pharmacy_name, pharmacy_phone,
        breakfast_time, lunch_time, dinner_time, bedtime, habits_notes,
        reminders_enabled, created_at
      ) VALUES (?, NULL, NULL, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(
      profileId,
      JANE_DOE_PROFILE.name,
      JANE_DOE_PROFILE.age,
      JANE_DOE_PROFILE.routineSummary,
      JSON.stringify(JANE_DOE_PROFILE.diagnoses),
      JANE_DOE_PROFILE.conditionSummary,
      JANE_DOE_PROFILE.pharmacyName,
      JANE_DOE_PROFILE.pharmacyPhone,
      JANE_DOE_PROFILE.breakfastTime,
      JANE_DOE_PROFILE.lunchTime,
      JANE_DOE_PROFILE.dinnerTime,
      JANE_DOE_PROFILE.bedtime,
      JANE_DOE_PROFILE.habitsNotes,
      nowIso
    );

    const medCodeToId = new Map<string, string>();
    const insertMed = db.prepare(
      `INSERT INTO medications (
        id, profile_id, name, generic_name, strength, directions, recorded_purpose,
        scheduled_times_json, timing_notes, provenance, reminder_enabled, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    );

    for (const m of JANE_DOE_PROFILE.medications) {
      const medId = `jane_med_${m.code}`;
      medCodeToId.set(m.code, medId);
      insertMed.run(
        medId,
        profileId,
        m.name,
        m.genericName,
        m.strength,
        m.directions,
        m.recordedPurpose,
        JSON.stringify(m.scheduledTimes),
        m.timingNotes,
        m.provenance,
        nowIso
      );
    }

    // Seed consultation note
    const note = JANE_DOE_PROFILE.consultationNote;
    db.prepare(
      `INSERT INTO notes (
        id, profile_id, note_date, pharmacist_name, pharmacy_name, title, summary, full_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'jane_note_01',
      profileId,
      formatLocalDateOffset(note.daysAgo, baseDate),
      note.pharmacistName,
      JANE_DOE_PROFILE.pharmacyName,
      note.title,
      note.summary,
      note.fullText
    );

    // Seed 14-day symptoms
    const insertSymptom = db.prepare(
      `INSERT INTO symptoms (
        id, profile_id, log_date, description, onset_time, severity, daily_impact, ongoing, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    JANE_DOE_14_DAY_SYMPTOMS.forEach((s, idx) => {
      const logDate = formatLocalDateOffset(s.daysAgo, baseDate);
      insertSymptom.run(
        `jane_sym_${idx + 1}`,
        profileId,
        logDate,
        s.description,
        s.onsetTime,
        s.severity,
        s.dailyImpact,
        s.ongoing,
        `${logDate}T12:00:00.000Z`
      );
    });

    // Seed 14-day food checks
    const insertCheck = db.prepare(
      `INSERT INTO checks (
        id, profile_id, check_date, created_at, query_items_json,
        overall_outcome, summary_headline, summary_action, result_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    JANE_DOE_14_DAY_CHECKS.forEach((c, idx) => {
      const checkDate = formatLocalDateOffset(c.daysAgo, baseDate);
      const stubResult: InteractionAnalysisResult = {
        overallOutcome: c.overallOutcome,
        summaryHeadline: c.summaryHeadline,
        summaryAction: c.summaryAction,
        checkedItems: c.queryItems,
        findings: [],
        pairwiseMatrix: [],
        evidenceNotice: 'Sample saved check from Jane Doe’s demo history.',
      };
      insertCheck.run(
        `jane_chk_${idx + 1}`,
        profileId,
        checkDate,
        `${checkDate}T14:30:00.000Z`,
        JSON.stringify(c.queryItems),
        c.overallOutcome,
        c.summaryHeadline,
        c.summaryAction,
        JSON.stringify(stubResult)
      );
    });

    // Seed 14-day scheduled dose logs + linked reminder events (all 4 scenarios)
    const insertDoseLog = db.prepare(
      `INSERT INTO dose_logs (
        id, profile_id, medication_id, scheduled_date, scheduled_time,
        status, source, taken_at, reason, note, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertReminderEvent = db.prepare(
      `INSERT INTO reminder_events (
        id, profile_id, client_event_key, medication_id, scheduled_date,
        scheduled_time, event_type, occurred_at, snooze_until
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const plans = buildJaneDoe14DayDosePlans();
    plans.forEach((plan, planIdx) => {
      const medId = medCodeToId.get(plan.medCode);
      if (!medId) return;
      const scheduledDate = formatLocalDateOffset(plan.daysAgo, baseDate);
      const updatedTime = plan.takenAt ?? plan.events[plan.events.length - 1]?.time ?? plan.scheduledTime;
      insertDoseLog.run(
        `jane_dose_${planIdx + 1}`,
        profileId,
        medId,
        scheduledDate,
        plan.scheduledTime,
        plan.status,
        plan.source,
        plan.takenAt,
        plan.reason,
        plan.note,
        `${scheduledDate}T${updatedTime}:00`
      );

      plan.events.forEach((ev, evIdx) => {
        const eventKey = `seed:${scheduledDate}:${plan.medCode}:${plan.scheduledTime}:${evIdx}:${ev.eventType}`;
        insertReminderEvent.run(
          `jane_rem_${planIdx + 1}_${evIdx + 1}`,
          profileId,
          eventKey,
          medId,
          scheduledDate,
          plan.scheduledTime,
          ev.eventType,
          `${scheduledDate}T${ev.time}:00`,
          ev.snoozeUntilTime ? `${scheduledDate}T${ev.snoozeUntilTime}:00` : null
        );
      });
    });

    db.prepare(`INSERT INTO app_meta (key, value) VALUES ('jane_doe_seeded_v1', '1')`).run();
  });

  txn.immediate();
}

/**
 * Seeds Jane Doe's 14-day synthetic diary notes ONCE (idempotent via app_meta) so
 * existing databases gain her historical notes on the redesigned Medication Diary
 * without ever duplicating or restoring notes a user deletes.
 */
export function seedJaneDoeDiaryNotesOnce(db: Database.Database, baseDate = new Date()): void {
  const txn = db.transaction(() => {
    const existing = db
      .prepare(`SELECT value FROM app_meta WHERE key = 'jane_doe_diary_notes_seeded_v1'`)
      .get() as { value: string } | undefined;
    if (existing?.value === '1') {
      return;
    }

    const janeProfile = db
      .prepare(`SELECT id FROM profiles WHERE id = 'profile_jane_doe'`)
      .get() as { id: string } | undefined;
    if (!janeProfile) {
      return;
    }

    const insertNote = db.prepare(
      `INSERT OR IGNORE INTO diary_notes (
        id, profile_id, log_date, content, logged_time, created_at
      ) VALUES (?, ?, ?, ?, ?, ?)`
    );

    JANE_DOE_14_DAY_DIARY_NOTES.forEach((n, idx) => {
      const logDate = formatLocalDateOffset(n.daysAgo, baseDate);
      insertNote.run(
        `jane_dnote_${idx + 1}`,
        'profile_jane_doe',
        logDate,
        n.content,
        n.loggedTime,
        `${logDate}T${n.loggedTime}:00`
      );
    });

    db.prepare(
      `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('jane_doe_diary_notes_seeded_v1', '1')`
    ).run();
  });

  txn.immediate();
}

/**
 * Seeds Jane Doe's two additional OCP DAP-structured consultation notes ONCE (idempotent
 * via app_meta) so both fresh and existing databases include them without duplicating rows.
 */
export function seedJaneDoeExtraConsultationNotesOnce(
  db: Database.Database,
  baseDate = new Date()
): void {
  const txn = db.transaction(() => {
    const existing = db
      .prepare(`SELECT value FROM app_meta WHERE key = 'jane_doe_ocp_notes_seeded_v1'`)
      .get() as { value: string } | undefined;
    if (existing?.value === '1') {
      return;
    }

    const janeProfile = db
      .prepare(`SELECT id FROM profiles WHERE id = 'profile_jane_doe'`)
      .get() as { id: string } | undefined;
    if (!janeProfile) {
      return;
    }

    const insertNote = db.prepare(
      `INSERT OR IGNORE INTO notes (
        id, profile_id, note_date, pharmacist_name, pharmacy_name, title, summary, full_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    JANE_DOE_EXTRA_CONSULTATION_NOTES.forEach((n, idx) => {
      insertNote.run(
        `jane_note_ocp_${idx + 1}`,
        'profile_jane_doe',
        formatLocalDateOffset(n.daysAgo, baseDate),
        n.pharmacistName,
        JANE_DOE_PROFILE.pharmacyName,
        n.title,
        n.summary,
        n.fullText
      );
    });

    db.prepare(
      `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('jane_doe_ocp_notes_seeded_v1', '1')`
    ).run();
  });

  txn.immediate();

  db.prepare(
    `UPDATE notes
     SET full_text = REPLACE(full_text, 'Medication Diary', 'Health Diary')
     WHERE profile_id = 'profile_jane_doe' AND full_text LIKE '%Medication Diary%'`
  ).run();
}

function mapProfileRow(row: Record<string, unknown>): PatientProfile {
  let diagnoses: string[] = [];
  try {
    const parsed = JSON.parse(String(row.diagnoses_json ?? '[]'));
    if (Array.isArray(parsed)) {
      diagnoses = parsed.map((d) => String(d));
    }
  } catch {
    diagnoses = [];
  }
  return {
    id: String(row.id),
    name: String(row.name),
    age: row.age === null || row.age === undefined ? null : Number(row.age),
    routineSummary: String(row.routine_summary),
    diagnoses,
    allergies: parseAllergiesJson(row.allergies_json),
    dietaryPreferences: parseStringArrayJson(row.dietary_preferences_json),
    conditionSummary: String(row.condition_summary ?? ''),
    isDefaultDemo: Boolean(row.is_default_demo),
    pharmacyName: String(row.pharmacy_name),
    pharmacyPhone: String(row.pharmacy_phone),
    breakfastTime: String(row.breakfast_time),
    lunchTime: String(row.lunch_time),
    dinnerTime: String(row.dinner_time),
    bedtime: String(row.bedtime),
    habitsNotes: String(row.habits_notes),
    routineSavedByPatientAt:
      row.routine_saved_by_patient_at === null || row.routine_saved_by_patient_at === undefined
        ? null
        : String(row.routine_saved_by_patient_at),
    remindersEnabled: Boolean(row.reminders_enabled),
    createdAt: String(row.created_at),
    medicationCount:
      row.medication_count === undefined ? undefined : Number(row.medication_count),
  };
}

function mapMedicationRow(row: Record<string, unknown>): Medication {
  let scheduledTimes: string[] = [];
  try {
    scheduledTimes = JSON.parse(String(row.scheduled_times_json ?? '[]'));
  } catch {
    scheduledTimes = [];
  }
  return {
    id: String(row.id),
    profileId: String(row.profile_id),
    name: String(row.name),
    genericName: String(row.generic_name),
    strength: String(row.strength),
    directions: String(row.directions),
    recordedPurpose: String(row.recorded_purpose ?? ''),
    scheduledTimes,
    timingNotes: String(row.timing_notes),
    provenance: row.provenance as MedicationProvenance,
    reminderEnabled: Boolean(row.reminder_enabled),
    createdAt: String(row.created_at),
  };
}

export function listProfiles(db: Database.Database): {
  profiles: PatientProfile[];
  remainingTemplates: number;
} {
  const rows = db
    .prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM medications m WHERE m.profile_id = p.id) AS medication_count
       FROM profiles p
       ORDER BY p.is_default_demo DESC, p.created_at ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const usedCountRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM template_allocations`)
    .get() as { cnt: number };

  return {
    profiles: rows.map(mapProfileRow),
    remainingTemplates: Math.max(0, SYNTHETIC_TEMPLATES.length - usedCountRow.cnt),
  };
}

/**
 * Atomically assigns an unused synthetic patient template from the 10-template pool.
 * Uses BEGIN IMMEDIATE + UNIQUE idempotency_key so concurrent requests never receive
 * the same template, and retries with the same idempotencyKey return the same workspace.
 */
export function connectPharmacyProfile(
  db: Database.Database,
  idempotencyKey: string
): ProfileBundle {
  const trimmedKey = idempotencyKey.trim();
  if (!trimmedKey || trimmedKey.length > 128) {
    throw new ValidationError('Missing or invalid request key.');
  }

  let assignedProfileId = '';

  const txn = db.transaction(() => {
    const existing = db
      .prepare(`SELECT id FROM profiles WHERE idempotency_key = ?`)
      .get(trimmedKey) as { id: string } | undefined;

    if (existing) {
      assignedProfileId = existing.id;
      return;
    }

    const allocatedRows = db
      .prepare(`SELECT template_id FROM template_allocations`)
      .all() as Array<{ template_id: string }>;
    const allocatedSet = new Set(allocatedRows.map((r) => r.template_id));

    const nextTemplate = SYNTHETIC_TEMPLATES.find((t) => !allocatedSet.has(t.templateId));
    if (!nextTemplate) {
      throw new PoolExhaustedError();
    }

    const profileId = `prof_${crypto.randomUUID().slice(0, 12)}`;
    const nowIso = new Date().toISOString();

    db.prepare(
      `INSERT INTO profiles (
        id, idempotency_key, template_id, is_default_demo, name, age,
        routine_summary, diagnoses_json, condition_summary, pharmacy_name, pharmacy_phone,
        breakfast_time, lunch_time, dinner_time, bedtime, habits_notes,
        reminders_enabled, created_at
      ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(
      profileId,
      trimmedKey,
      nextTemplate.templateId,
      nextTemplate.name,
      nextTemplate.age,
      nextTemplate.routineSummary,
      JSON.stringify(nextTemplate.diagnoses),
      nextTemplate.conditionSummary,
      nextTemplate.pharmacyName,
      nextTemplate.pharmacyPhone,
      nextTemplate.breakfastTime,
      nextTemplate.lunchTime,
      nextTemplate.dinnerTime,
      nextTemplate.bedtime,
      nextTemplate.habitsNotes,
      nowIso
    );

    db.prepare(
      `INSERT INTO template_allocations (template_id, profile_id, allocated_at) VALUES (?, ?, ?)`
    ).run(nextTemplate.templateId, profileId, nowIso);

    const insertMed = db.prepare(
      `INSERT INTO medications (
        id, profile_id, name, generic_name, strength, directions, recorded_purpose,
        scheduled_times_json, timing_notes, provenance, reminder_enabled, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'imported_pharmacy', 0, ?)`
    );

    for (const m of nextTemplate.medications) {
      insertMed.run(
        `med_${crypto.randomUUID().slice(0, 12)}`,
        profileId,
        m.name,
        m.genericName,
        m.strength,
        m.directions,
        m.recordedPurpose,
        JSON.stringify(m.scheduledTimes),
        m.timingNotes,
        nowIso
      );
    }

    const note = nextTemplate.consultationNote;
    db.prepare(
      `INSERT INTO notes (
        id, profile_id, note_date, pharmacist_name, pharmacy_name, title, summary, full_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `note_${crypto.randomUUID().slice(0, 12)}`,
      profileId,
      formatLocalDateOffset(note.daysAgo),
      note.pharmacistName,
      nextTemplate.pharmacyName,
      note.title,
      note.summary,
      note.fullText
    );

    assignedProfileId = profileId;
  });

  txn.immediate();
  migrateProfileRoutineMemories(db, assignedProfileId);
  return getProfileBundle(db, assignedProfileId);
}

export function getProfileBundle(db: Database.Database, profileId: string): ProfileBundle {
  const profileRow = db
    .prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM medications m WHERE m.profile_id = p.id) AS medication_count
       FROM profiles p WHERE p.id = ?`
    )
    .get(profileId) as Record<string, unknown> | undefined;

  if (!profileRow) {
    throw new ValidationError('Patient profile not found.', 404);
  }

  const medRows = db
    .prepare(`SELECT * FROM medications WHERE profile_id = ? ORDER BY created_at ASC, name ASC`)
    .all(profileId) as Array<Record<string, unknown>>;
  const medications = medRows.map(mapMedicationRow);

  const symptomRows = db
    .prepare(`SELECT * FROM symptoms WHERE profile_id = ? ORDER BY log_date DESC, created_at DESC`)
    .all(profileId) as Array<Record<string, unknown>>;
  const symptoms: SymptomEntry[] = symptomRows.map((r) => ({
    id: String(r.id),
    profileId: String(r.profile_id),
    logDate: String(r.log_date),
    description: String(r.description),
    onsetTime: String(r.onset_time),
    severity: r.severity as SymptomSeverity,
    dailyImpact: r.daily_impact as SymptomImpact,
    ongoing: r.ongoing as SymptomOngoing,
    createdAt: String(r.created_at),
  }));

  const diaryNoteRows = db
    .prepare(
      `SELECT * FROM diary_notes WHERE profile_id = ? ORDER BY log_date DESC, created_at DESC`
    )
    .all(profileId) as Array<Record<string, unknown>>;
  const diaryNotes: DiaryNote[] = diaryNoteRows.map((r) => ({
    id: String(r.id),
    profileId: String(r.profile_id),
    logDate: String(r.log_date),
    content: String(r.content),
    loggedTime: String(r.logged_time ?? ''),
    createdAt: String(r.created_at),
  }));

  const doseRows = db
    .prepare(
      `SELECT * FROM dose_logs WHERE profile_id = ? ORDER BY scheduled_date DESC, scheduled_time ASC`
    )
    .all(profileId) as Array<Record<string, unknown>>;
  const doseLogs: DoseLog[] = doseRows.map((r) => ({
    id: String(r.id),
    profileId: String(r.profile_id),
    medicationId: String(r.medication_id),
    scheduledDate: String(r.scheduled_date),
    scheduledTime: String(r.scheduled_time),
    status: r.status as DoseStatus,
    source: r.source as DoseLogSource,
    takenAt: r.taken_at === null ? null : String(r.taken_at),
    reason: String(r.reason),
    note: String(r.note),
    updatedAt: String(r.updated_at),
  }));

  const eventRows = db
    .prepare(
      `SELECT * FROM reminder_events WHERE profile_id = ? ORDER BY scheduled_date DESC, occurred_at ASC`
    )
    .all(profileId) as Array<Record<string, unknown>>;
  const reminderEvents: ReminderEvent[] = eventRows.map((r) => ({
    id: String(r.id),
    profileId: String(r.profile_id),
    clientEventKey: String(r.client_event_key),
    medicationId: String(r.medication_id),
    scheduledDate: String(r.scheduled_date),
    scheduledTime: String(r.scheduled_time),
    eventType: r.event_type as ReminderEventType,
    occurredAt: String(r.occurred_at),
    snoozeUntil: r.snooze_until === null ? null : String(r.snooze_until),
  }));

  const checkRows = db
    .prepare(`SELECT * FROM checks WHERE profile_id = ? ORDER BY check_date DESC, created_at DESC`)
    .all(profileId) as Array<Record<string, unknown>>;
  const checks: CheckRecord[] = checkRows.map((r) => ({
    id: String(r.id),
    profileId: String(r.profile_id),
    checkDate: String(r.check_date),
    createdAt: String(r.created_at),
    queryItems: JSON.parse(String(r.query_items_json)),
    overallOutcome: r.overall_outcome as CheckRecord['overallOutcome'],
    summaryHeadline: String(r.summary_headline),
    summaryAction: String(r.summary_action),
    resultJson: JSON.parse(String(r.result_json)),
  }));

  const noteRows = db
    .prepare(`SELECT * FROM notes WHERE profile_id = ? ORDER BY note_date DESC`)
    .all(profileId) as Array<Record<string, unknown>>;
  const notes: ConsultationNote[] = noteRows.map((r) => ({
    id: String(r.id),
    profileId: String(r.profile_id),
    noteDate: String(r.note_date),
    pharmacistName: String(r.pharmacist_name),
    pharmacyName: String(r.pharmacy_name),
    title: String(r.title),
    summary: String(r.summary),
    fullText: String(r.full_text),
  }));

  const msgRows = db
    .prepare(`SELECT * FROM pharmacist_messages WHERE profile_id = ? ORDER BY created_at DESC`)
    .all(profileId) as Array<Record<string, unknown>>;
  const messages: PharmacistMessage[] = msgRows.map((r) => ({
    id: String(r.id),
    profileId: String(r.profile_id),
    subject: String(r.subject),
    body: String(r.body),
    attachedSummary: r.attached_summary === null ? null : String(r.attached_summary),
    status: r.status as PharmacistMessage['status'],
    createdAt: String(r.created_at),
    repliedAt: r.replied_at === null ? null : String(r.replied_at),
    replyBody: r.reply_body === null ? null : String(r.reply_body),
    replyPharmacistName:
      r.reply_pharmacist_name === null ? null : String(r.reply_pharmacist_name),
  }));

  const apptRows = db
    .prepare(`SELECT * FROM appointments WHERE profile_id = ? ORDER BY created_at DESC`)
    .all(profileId) as Array<Record<string, unknown>>;
  const appointments: PharmacyAppointment[] = apptRows.map((r) => ({
    id: String(r.id),
    profileId: String(r.profile_id),
    appointmentType: String(r.appointment_type),
    requestedDate: String(r.requested_date),
    requestedTime: String(r.requested_time),
    notes: String(r.notes),
    status: 'Confirmed (demo)',
    createdAt: String(r.created_at),
  }));

  return {
    profile: mapProfileRow(profileRow),
    medications,
    schedule: buildPharmacySchedule(medications),
    symptoms,
    diaryNotes,
    doseLogs,
    reminderEvents,
    checks,
    notes,
    messages,
    appointments,
    confirmedMeals: listConfirmedMeals(db, profileId),
    memories: listPatientMemories(db, profileId),
    followUps: listAgentFollowUps(db, profileId),
    groceryReceipts: listGroceryReceipts(db, profileId),
    availableGroceries: listAvailableGroceries(db, profileId),
    aiMode: getAiExecutionMode(),
  };
}

export function updateProfilePreferences(
  db: Database.Database,
  profileId: string,
  updates: {
    breakfastTime?: string;
    lunchTime?: string;
    dinnerTime?: string;
    bedtime?: string;
    habitsNotes?: string;
  }
): PatientProfile {
  const existing = db
    .prepare(`SELECT * FROM profiles WHERE id = ?`)
    .get(profileId) as Record<string, unknown> | undefined;
  if (!existing) {
    throw new ValidationError('Patient profile not found.', 404);
  }

  const nowIso = new Date().toISOString();
  const nextBreakfast = updates.breakfastTime ?? String(existing.breakfast_time);
  const nextLunch = updates.lunchTime ?? String(existing.lunch_time);
  const nextDinner = updates.dinnerTime ?? String(existing.dinner_time);
  const nextBedtime = updates.bedtime ?? String(existing.bedtime);
  const nextNotes = updates.habitsNotes ?? String(existing.habits_notes);

  const txn = db.transaction(() => {
    db.prepare(
      `UPDATE profiles
       SET breakfast_time = ?, lunch_time = ?, dinner_time = ?, bedtime = ?, habits_notes = ?,
           routine_saved_by_patient_at = ?
       WHERE id = ?`
    ).run(nextBreakfast, nextLunch, nextDinner, nextBedtime, nextNotes, nowIso, profileId);

    const upsertRoutineMem = db.prepare(
      `INSERT INTO patient_memories (
        id, profile_id, category, memory_key, summary_text, structured_value_json,
        source_type, status, confirmation_mode, supporting_records_json, relevant_dates_json,
        confidence_count, dismissed_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'patient_confirmed', 'confirmed', 'explicit_manual', '[]', '[]', 1, 0, ?, ?)
      ON CONFLICT(profile_id, memory_key) DO UPDATE SET
        summary_text = excluded.summary_text,
        structured_value_json = excluded.structured_value_json,
        source_type = 'patient_confirmed',
        status = 'confirmed',
        confirmation_mode = 'explicit_manual',
        updated_at = excluded.updated_at`
    );

    const slotUpdates: Array<[string, string, string, string]> = [
      ['routine:meal_time:breakfast', 'Breakfast', nextBreakfast, 'breakfast'],
      ['routine:meal_time:lunch', 'Lunch', nextLunch, 'lunch'],
      ['routine:meal_time:dinner', 'Dinner', nextDinner, 'dinner'],
      ['routine:meal_time:bedtime', 'Bedtime', nextBedtime, 'bedtime'],
    ];
    for (const [mKey, label, val, slot] of slotUpdates) {
      if (!val) continue;
      upsertRoutineMem.run(
        `mem_${crypto.randomUUID().slice(0, 12)}`,
        profileId,
        'meal_time',
        mKey,
        `${label} around ${val}`,
        JSON.stringify({ slot, time: val, label }),
        nowIso,
        nowIso
      );
    }

    if (nextNotes.trim()) {
      upsertRoutineMem.run(
        `mem_${crypto.randomUUID().slice(0, 12)}`,
        profileId,
        'preference',
        'routine:habits_notes',
        nextNotes.trim(),
        JSON.stringify({ note: nextNotes.trim(), label: 'Daily foods & drinks' }),
        nowIso,
        nowIso
      );
    }
  });
  txn();

  const refreshed = db
    .prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM medications m WHERE m.profile_id = p.id) AS medication_count
       FROM profiles p WHERE p.id = ?`
    )
    .get(profileId) as Record<string, unknown>;
  return mapProfileRow(refreshed);
}

export function setAllRemindersEnabled(
  db: Database.Database,
  profileId: string,
  enabled: boolean
): { remindersEnabled: boolean; enabledDoseCount: number } {
  const exists = db.prepare(`SELECT id FROM profiles WHERE id = ?`).get(profileId);
  if (!exists) {
    throw new ValidationError('Patient profile not found.', 404);
  }

  let enabledDoseCount = 0;
  const txn = db.transaction(() => {
    db.prepare(`UPDATE profiles SET reminders_enabled = ? WHERE id = ?`).run(
      enabled ? 1 : 0,
      profileId
    );
    db.prepare(`UPDATE medications SET reminder_enabled = ? WHERE profile_id = ?`).run(
      enabled ? 1 : 0,
      profileId
    );
    const meds = db
      .prepare(`SELECT scheduled_times_json FROM medications WHERE profile_id = ?`)
      .all(profileId) as Array<{ scheduled_times_json: string }>;
    for (const m of meds) {
      try {
        const times = JSON.parse(m.scheduled_times_json) as string[];
        if (enabled) enabledDoseCount += times.length;
      } catch {
        // ignore malformed
      }
    }
  });
  txn.immediate();
  return { remindersEnabled: enabled, enabledDoseCount };
}

export function addMedication(
  db: Database.Database,
  profileId: string,
  input: {
    name: string;
    genericName?: string;
    strength?: string;
    directions?: string;
    recordedPurpose?: string;
    scheduledTimes?: string[];
    timingNotes?: string;
  }
): Medication {
  const exists = db.prepare(`SELECT id FROM profiles WHERE id = ?`).get(profileId);
  if (!exists) {
    throw new ValidationError('Patient profile not found.', 404);
  }
  const cleanName = input.name.trim();
  if (!cleanName) {
    throw new ValidationError('Please enter a medicine name.');
  }
  const medId = `med_${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  const times = (input.scheduledTimes ?? [])
    .map((t) => t.trim())
    .filter((t) => /^\d{2}:\d{2}$/.test(t));

  const txn = db.transaction(() => {
    db.prepare(
      `INSERT INTO medications (
        id, profile_id, name, generic_name, strength, directions, recorded_purpose,
        scheduled_times_json, timing_notes, provenance, reminder_enabled, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'patient_entered', 0, ?)`
    ).run(
      medId,
      profileId,
      cleanName,
      (input.genericName?.trim() || cleanName).toLowerCase(),
      input.strength?.trim() ?? '',
      input.directions?.trim() ?? '',
      input.recordedPurpose?.trim() ?? '',
      JSON.stringify(times),
      input.timingNotes?.trim() ?? '',
      nowIso
    );
    invalidateProfileInteractionCache(db, profileId);
    const fp = crypto
      .createHash('sha256')
      .update(`${profileId}|medicine_added|${medId}|${cleanName}|${times.join(',')}`)
      .digest('hex')
      .slice(0, 24);
    enqueueAgentEventInTx(db, {
      profileId,
      eventType: 'medicine_changed',
      sourceTable: 'medications',
      sourceRecordId: medId,
      eventFingerprint: fp,
      payload: { action: 'added', medicationName: cleanName },
    });
  });
  txn();

  const row = db.prepare(`SELECT * FROM medications WHERE id = ?`).get(medId) as Record<
    string,
    unknown
  >;
  return mapMedicationRow(row);
}

export function updateMedication(
  db: Database.Database,
  profileId: string,
  medId: string,
  input: {
    name?: string;
    strength?: string;
    directions?: string;
    recordedPurpose?: string;
    scheduledTimes?: string[];
    timingNotes?: string;
    reminderEnabled?: boolean;
  }
): Medication {
  const row = db
    .prepare(`SELECT * FROM medications WHERE id = ? AND profile_id = ?`)
    .get(medId, profileId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new ValidationError('Medicine not found.', 404);
  }
  const current = mapMedicationRow(row);
  const modifiesDetails =
    input.name !== undefined ||
    input.strength !== undefined ||
    input.directions !== undefined ||
    input.recordedPurpose !== undefined ||
    input.scheduledTimes !== undefined ||
    input.timingNotes !== undefined;
  if (current.provenance === 'imported_pharmacy' && modifiesDetails) {
    throw new ValidationError(
      'Prescription medicines must be updated through your pharmacy.',
      403
    );
  }

  const nextName = input.name !== undefined ? input.name.trim() : current.name;
  if (!nextName) {
    throw new ValidationError('Medicine name cannot be empty.');
  }
  const nextTimes =
    input.scheduledTimes !== undefined
      ? input.scheduledTimes.map((t) => t.trim()).filter((t) => /^\d{2}:\d{2}$/.test(t))
      : current.scheduledTimes;

  const txn = db.transaction(() => {
    db.prepare(
      `UPDATE medications
       SET name = ?, strength = ?, directions = ?, recorded_purpose = ?, scheduled_times_json = ?, timing_notes = ?, reminder_enabled = ?
       WHERE id = ? AND profile_id = ?`
    ).run(
      nextName,
      input.strength !== undefined ? input.strength.trim() : current.strength,
      input.directions !== undefined ? input.directions.trim() : current.directions,
      input.recordedPurpose !== undefined
        ? input.recordedPurpose.trim()
        : current.recordedPurpose,
      JSON.stringify(nextTimes),
      input.timingNotes !== undefined ? input.timingNotes.trim() : current.timingNotes,
      input.reminderEnabled !== undefined
        ? input.reminderEnabled
          ? 1
          : 0
        : current.reminderEnabled
        ? 1
        : 0,
      medId,
      profileId
    );
    if (modifiesDetails) {
      invalidateProfileInteractionCache(db, profileId);
      const fp = crypto
        .createHash('sha256')
        .update(`${profileId}|medicine_updated|${medId}|${nextName}|${nextTimes.join(',')}`)
        .digest('hex')
        .slice(0, 24);
      enqueueAgentEventInTx(db, {
        profileId,
        eventType: 'medicine_changed',
        sourceTable: 'medications',
        sourceRecordId: medId,
        eventFingerprint: fp,
        payload: { action: 'updated', medicationName: nextName },
      });
    }
  });
  txn();

  const updated = db.prepare(`SELECT * FROM medications WHERE id = ?`).get(medId) as Record<
    string,
    unknown
  >;
  return mapMedicationRow(updated);
}

export function deleteMedication(
  db: Database.Database,
  profileId: string,
  medId: string
): void {
  const txn = db.transaction(() => {
    const target = db
      .prepare(`SELECT provenance FROM medications WHERE id = ? AND profile_id = ?`)
      .get(medId, profileId) as { provenance: string } | undefined;
    if (!target) {
      throw new ValidationError('Medicine not found.', 404);
    }
    if (target.provenance === 'imported_pharmacy') {
      throw new ValidationError(
        'Prescription medicines must be removed through your pharmacy.',
        403
      );
    }

    const countRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM medications WHERE profile_id = ?`)
      .get(profileId) as { cnt: number };
    if (countRow.cnt <= 1) {
      throw new ValidationError(
        'Each patient profile needs at least one saved medicine. Add another medicine before removing this one.',
        409
      );
    }
    const info = db
      .prepare(`DELETE FROM medications WHERE id = ? AND profile_id = ?`)
      .run(medId, profileId);
    if (info.changes === 0) {
      throw new ValidationError('Medicine not found.', 404);
    }
    invalidateProfileInteractionCache(db, profileId);
    const fp = crypto
      .createHash('sha256')
      .update(`${profileId}|medicine_deleted|${medId}`)
      .digest('hex')
      .slice(0, 24);
    enqueueAgentEventInTx(db, {
      profileId,
      eventType: 'medicine_changed',
      sourceTable: 'medications',
      sourceRecordId: medId,
      eventFingerprint: fp,
      payload: { action: 'deleted', medicationId: medId },
    });
  });
  txn.immediate();
}

/**
 * Records a live reminder action (marked_taken | snoozed | dismissed) idempotently.
 * - Never writes preview reminders (rejects isPreview === true).
 * - Prevents duplicates via UNIQUE (profile_id, client_event_key).
 * - Never infers 'missed' from 'snoozed' or 'dismissed'.
 */
export function recordReminderEvent(
  db: Database.Database,
  profileId: string,
  input: {
    clientEventKey: string;
    medicationId: string;
    scheduledDate: string;
    scheduledTime: string;
    eventType: ReminderEventType;
    occurredAt: string;
    takenAt?: string | null;
    snoozeUntil?: string | null;
    clientToday?: string;
    isPreview?: boolean;
  }
): { event: ReminderEvent; doseLog: DoseLog; deduplicated: boolean } {
  if (input.isPreview) {
    throw new ValidationError('Preview reminders are not saved to the health diary.', 400);
  }
  assertNotFutureDate(input.scheduledDate, input.clientToday);

  const med = db
    .prepare(`SELECT id FROM medications WHERE id = ? AND profile_id = ?`)
    .get(input.medicationId, profileId);
  if (!med) {
    throw new ValidationError('Medicine not found for this patient.', 404);
  }

  let deduplicated = false;
  let eventId = '';

  const txn = db.transaction(() => {
    const existingEvent = db
      .prepare(`SELECT * FROM reminder_events WHERE profile_id = ? AND client_event_key = ?`)
      .get(profileId, input.clientEventKey) as Record<string, unknown> | undefined;

    if (existingEvent) {
      deduplicated = true;
      eventId = String(existingEvent.id);
    } else {
      eventId = `rem_${crypto.randomUUID().slice(0, 12)}`;
      db.prepare(
        `INSERT INTO reminder_events (
          id, profile_id, client_event_key, medication_id, scheduled_date,
          scheduled_time, event_type, occurred_at, snooze_until
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        eventId,
        profileId,
        input.clientEventKey,
        input.medicationId,
        input.scheduledDate,
        input.scheduledTime,
        input.eventType,
        input.occurredAt,
        input.snoozeUntil ?? null
      );
    }

    const existingDose = db
      .prepare(
        `SELECT * FROM dose_logs
         WHERE profile_id = ? AND medication_id = ? AND scheduled_date = ? AND scheduled_time = ?`
      )
      .get(profileId, input.medicationId, input.scheduledDate, input.scheduledTime) as
      | Record<string, unknown>
      | undefined;

    if (input.eventType === 'marked_taken') {
      const confirmedTime = input.takenAt || input.occurredAt.slice(11, 16) || input.scheduledTime;
      if (existingDose) {
        db.prepare(
          `UPDATE dose_logs
           SET status = 'taken', source = 'reminder', taken_at = ?, updated_at = ?
           WHERE id = ?`
        ).run(confirmedTime, input.occurredAt, String(existingDose.id));
      } else {
        db.prepare(
          `INSERT INTO dose_logs (
            id, profile_id, medication_id, scheduled_date, scheduled_time,
            status, source, taken_at, reason, note, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'taken', 'reminder', ?, '', '', ?)`
        ).run(
          `dose_${crypto.randomUUID().slice(0, 12)}`,
          profileId,
          input.medicationId,
          input.scheduledDate,
          input.scheduledTime,
          confirmedTime,
          input.occurredAt
        );
      }
    } else if (!existingDose) {
      // Snoozing or dismissing NEVER infers 'missed'; keep explicitly 'not_recorded'
      db.prepare(
        `INSERT INTO dose_logs (
          id, profile_id, medication_id, scheduled_date, scheduled_time,
          status, source, taken_at, reason, note, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'not_recorded', 'reminder', NULL, '', '', ?)`
      ).run(
        `dose_${crypto.randomUUID().slice(0, 12)}`,
        profileId,
        input.medicationId,
        input.scheduledDate,
        input.scheduledTime,
        input.occurredAt
      );
    }
  });

  txn.immediate();

  const evRow = db
    .prepare(`SELECT * FROM reminder_events WHERE id = ?`)
    .get(eventId) as Record<string, unknown>;
  const doseRow = db
    .prepare(
      `SELECT * FROM dose_logs
       WHERE profile_id = ? AND medication_id = ? AND scheduled_date = ? AND scheduled_time = ?`
    )
    .get(profileId, input.medicationId, input.scheduledDate, input.scheduledTime) as Record<
    string,
    unknown
  >;

  return {
    deduplicated,
    event: {
      id: String(evRow.id),
      profileId: String(evRow.profile_id),
      clientEventKey: String(evRow.client_event_key),
      medicationId: String(evRow.medication_id),
      scheduledDate: String(evRow.scheduled_date),
      scheduledTime: String(evRow.scheduled_time),
      eventType: evRow.event_type as ReminderEventType,
      occurredAt: String(evRow.occurred_at),
      snoozeUntil: evRow.snooze_until === null ? null : String(evRow.snooze_until),
    },
    doseLog: {
      id: String(doseRow.id),
      profileId: String(doseRow.profile_id),
      medicationId: String(doseRow.medication_id),
      scheduledDate: String(doseRow.scheduled_date),
      scheduledTime: String(doseRow.scheduled_time),
      status: doseRow.status as DoseStatus,
      source: doseRow.source as DoseLogSource,
      takenAt: doseRow.taken_at === null ? null : String(doseRow.taken_at),
      reason: String(doseRow.reason),
      note: String(doseRow.note),
      updatedAt: String(doseRow.updated_at),
    },
  };
}

export function upsertDoseLog(
  db: Database.Database,
  profileId: string,
  input: {
    medicationId: string;
    scheduledDate: string;
    scheduledTime: string;
    status: DoseStatus;
    takenAt?: string | null;
    reason?: string;
    note?: string;
    clientToday?: string;
  }
): DoseLog {
  assertNotFutureDate(input.scheduledDate, input.clientToday);

  const med = db
    .prepare(`SELECT id FROM medications WHERE id = ? AND profile_id = ?`)
    .get(input.medicationId, profileId);
  if (!med) {
    throw new ValidationError('Medicine not found for this patient.', 404);
  }

  const nowIso = new Date().toISOString();
  const normalizedTakenAt =
    input.status === 'taken'
      ? input.takenAt === undefined
        ? input.scheduledTime
        : input.takenAt
      : input.status === 'taken_late'
      ? input.takenAt === undefined
        ? null
        : input.takenAt
      : null;

  let doseId = '';
  const txn = db.transaction(() => {
    const existing = db
      .prepare(
        `SELECT id FROM dose_logs
         WHERE profile_id = ? AND medication_id = ? AND scheduled_date = ? AND scheduled_time = ?`
      )
      .get(profileId, input.medicationId, input.scheduledDate, input.scheduledTime) as
      | { id: string }
      | undefined;

    if (existing) {
      doseId = existing.id;
      db.prepare(
        `UPDATE dose_logs
         SET status = ?, source = 'manual', taken_at = ?, reason = ?, note = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        input.status,
        normalizedTakenAt,
        input.reason?.trim() ?? '',
        input.note?.trim() ?? '',
        nowIso,
        existing.id
      );
    } else {
      doseId = `dose_${crypto.randomUUID().slice(0, 12)}`;
      db.prepare(
        `INSERT INTO dose_logs (
          id, profile_id, medication_id, scheduled_date, scheduled_time,
          status, source, taken_at, reason, note, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?)`
      ).run(
        doseId,
        profileId,
        input.medicationId,
        input.scheduledDate,
        input.scheduledTime,
        input.status,
        normalizedTakenAt,
        input.reason?.trim() ?? '',
        input.note?.trim() ?? '',
        nowIso
      );
    }

    if (input.status === 'missed' || input.status === 'taken_late') {
      const fp = crypto
        .createHash('sha256')
        .update(`${profileId}|dose_recorded|${input.medicationId}|${input.scheduledDate}|${input.scheduledTime}|${input.status}`)
        .digest('hex')
        .slice(0, 24);
      enqueueAgentEventInTx(db, {
        profileId,
        eventType: 'dose_recorded',
        sourceTable: 'dose_logs',
        sourceRecordId: doseId,
        eventFingerprint: fp,
        payload: {
          medicationId: input.medicationId,
          scheduledDate: input.scheduledDate,
          scheduledTime: input.scheduledTime,
          status: input.status,
        },
      });
    }
  });
  txn();

  const row = db
    .prepare(
      `SELECT * FROM dose_logs
       WHERE profile_id = ? AND medication_id = ? AND scheduled_date = ? AND scheduled_time = ?`
    )
    .get(profileId, input.medicationId, input.scheduledDate, input.scheduledTime) as Record<
    string,
    unknown
  >;

  return {
    id: String(row.id),
    profileId: String(row.profile_id),
    medicationId: String(row.medication_id),
    scheduledDate: String(row.scheduled_date),
    scheduledTime: String(row.scheduled_time),
    status: row.status as DoseStatus,
    source: row.source as DoseLogSource,
    takenAt: row.taken_at === null ? null : String(row.taken_at),
    reason: String(row.reason),
    note: String(row.note),
    updatedAt: String(row.updated_at),
  };
}

export function addSymptom(
  db: Database.Database,
  profileId: string,
  input: {
    logDate: string;
    description: string;
    onsetTime: string;
    severity: SymptomSeverity;
    dailyImpact: SymptomImpact;
    ongoing: SymptomOngoing;
    clientToday?: string;
  }
): SymptomEntry {
  assertNotFutureDate(input.logDate, input.clientToday);
  const cleanDesc = input.description.trim();
  if (!cleanDesc) {
    throw new ValidationError('Please describe how you have been feeling.');
  }

  const exists = db.prepare(`SELECT id FROM profiles WHERE id = ?`).get(profileId);
  if (!exists) {
    throw new ValidationError('Patient profile not found.', 404);
  }

  const id = `sym_${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();

  const txn = db.transaction(() => {
    db.prepare(
      `INSERT INTO symptoms (
        id, profile_id, log_date, description, onset_time, severity, daily_impact, ongoing, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      profileId,
      input.logDate,
      cleanDesc,
      input.onsetTime.trim() || 'Not sure',
      input.severity,
      input.dailyImpact,
      input.ongoing,
      nowIso
    );

    const fp = crypto
      .createHash('sha256')
      .update(`${profileId}|symptom_added|${id}|${input.logDate}|${cleanDesc}`)
      .digest('hex')
      .slice(0, 24);
    enqueueAgentEventInTx(db, {
      profileId,
      eventType: 'symptom_added',
      sourceTable: 'symptoms',
      sourceRecordId: id,
      eventFingerprint: fp,
      payload: {
        logDate: input.logDate,
        description: cleanDesc,
        severity: input.severity,
        ongoing: input.ongoing,
      },
    });
  });
  txn();

  return {
    id,
    profileId,
    logDate: input.logDate,
    description: cleanDesc,
    onsetTime: input.onsetTime.trim() || 'Not sure',
    severity: input.severity,
    dailyImpact: input.dailyImpact,
    ongoing: input.ongoing,
    createdAt: nowIso,
  };
}

export function deleteSymptom(
  db: Database.Database,
  profileId: string,
  symptomId: string
): void {
  const info = db
    .prepare(`DELETE FROM symptoms WHERE id = ? AND profile_id = ?`)
    .run(symptomId, profileId);
  if (info.changes === 0) {
    throw new ValidationError('Symptom entry not found.', 404);
  }
}

export function addDiaryNote(
  db: Database.Database,
  profileId: string,
  input: {
    logDate: string;
    content: string;
    loggedTime?: string;
    clientToday?: string;
  }
): DiaryNote {
  assertNotFutureDate(input.logDate, input.clientToday);
  const cleanContent = input.content.trim();
  if (!cleanContent) {
    throw new ValidationError('Please write a note before saving.');
  }

  const exists = db.prepare(`SELECT id FROM profiles WHERE id = ?`).get(profileId);
  if (!exists) {
    throw new ValidationError('Patient profile not found.', 404);
  }

  const id = `dnote_${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  const loggedTime = (input.loggedTime ?? '').trim();

  const txn = db.transaction(() => {
    db.prepare(
      `INSERT INTO diary_notes (
        id, profile_id, log_date, content, logged_time, created_at
      ) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, profileId, input.logDate, cleanContent, loggedTime, nowIso);

    const fp = crypto
      .createHash('sha256')
      .update(`${profileId}|diary_added|${id}|${input.logDate}|${cleanContent}`)
      .digest('hex')
      .slice(0, 24);
    enqueueAgentEventInTx(db, {
      profileId,
      eventType: 'diary_added',
      sourceTable: 'diary_notes',
      sourceRecordId: id,
      eventFingerprint: fp,
      payload: {
        logDate: input.logDate,
        content: cleanContent,
      },
    });
  });
  txn();

  return {
    id,
    profileId,
    logDate: input.logDate,
    content: cleanContent,
    loggedTime,
    createdAt: nowIso,
  };
}

export function deleteDiaryNote(
  db: Database.Database,
  profileId: string,
  noteId: string
): void {
  const info = db
    .prepare(`DELETE FROM diary_notes WHERE id = ? AND profile_id = ?`)
    .run(noteId, profileId);
  if (info.changes === 0) {
    throw new ValidationError('Diary note not found.', 404);
  }
}

export function saveCheckRecord(
  db: Database.Database,
  profileId: string,
  checkDate: string,
  queryItems: string[],
  result: InteractionAnalysisResult
): CheckRecord {
  const id = `chk_${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  const safeDate = isValidLocalDate(checkDate) ? checkDate : formatLocalDateOffset(0);

  db.prepare(
    `INSERT INTO checks (
      id, profile_id, check_date, created_at, query_items_json,
      overall_outcome, summary_headline, summary_action, result_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    profileId,
    safeDate,
    nowIso,
    JSON.stringify(queryItems),
    result.overallOutcome,
    result.summaryHeadline,
    result.summaryAction,
    JSON.stringify(result)
  );

  return {
    id,
    profileId,
    checkDate: safeDate,
    createdAt: nowIso,
    queryItems,
    overallOutcome: result.overallOutcome,
    summaryHeadline: result.summaryHeadline,
    summaryAction: result.summaryAction,
    resultJson: result,
  };
}

export function createPharmacistMessage(
  db: Database.Database,
  profileId: string,
  input: {
    subject: string;
    body: string;
    attachedSummary?: string | null;
  }
): PharmacistMessage {
  const exists = db.prepare(`SELECT id FROM profiles WHERE id = ?`).get(profileId);
  if (!exists) {
    throw new ValidationError('Patient profile not found.', 404);
  }
  const cleanBody = input.body.trim();
  if (!cleanBody) {
    throw new ValidationError('Please write a question for your pharmacist.');
  }

  const id = `msg_${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  const subject = input.subject.trim() || 'Medication question';
  const attachedSummary =
    input.attachedSummary && input.attachedSummary.trim().length > 0
      ? input.attachedSummary.trim()
      : null;

  db.prepare(
    `INSERT INTO pharmacist_messages (
      id, profile_id, subject, body, attached_summary, status, created_at
    ) VALUES (?, ?, ?, ?, ?, 'awaiting_review', ?)`
  ).run(id, profileId, subject, cleanBody, attachedSummary, nowIso);

  return {
    id,
    profileId,
    subject,
    body: cleanBody,
    attachedSummary,
    status: 'awaiting_review',
    createdAt: nowIso,
    repliedAt: null,
    replyBody: null,
    replyPharmacistName: null,
  };
}

export function simulatePharmacistReply(
  db: Database.Database,
  profileId: string,
  messageId: string
): PharmacistMessage {
  const row = db
    .prepare(`SELECT * FROM pharmacist_messages WHERE id = ? AND profile_id = ?`)
    .get(messageId, profileId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new ValidationError('Message not found.', 404);
  }

  const profileRow = db
    .prepare(`SELECT name, pharmacy_name FROM profiles WHERE id = ?`)
    .get(profileId) as { name: string; pharmacy_name: string };

  const repliedAt = new Date().toISOString();
  const pharmacistName = 'Dr. Hannah Brooks, PharmD (Simulated demo reply)';
  const hasSummary = Boolean(row.attached_summary);
  const replyBody = hasSummary
    ? `Thank you for sharing your question and health diary summary with ${profileRow.pharmacy_name}. We reviewed your notes and will keep your current pharmacy schedule unchanged until we speak. Please do not stop or adjust any prescription doses on your own—call our pharmacy counter or book a short consultation so we can go through your timing and questions together.`
    : `Thank you for messaging ${profileRow.pharmacy_name}. We received your question and noted it on your profile. Please continue taking your medicines as printed on your labels unless your prescriber advises otherwise, and feel free to call our counter if you would like to review your schedule together.`;

  db.prepare(
    `UPDATE pharmacist_messages
     SET status = 'answered', replied_at = ?, reply_body = ?, reply_pharmacist_name = ?
     WHERE id = ? AND profile_id = ?`
  ).run(repliedAt, replyBody, pharmacistName, messageId, profileId);

  const updated = db
    .prepare(`SELECT * FROM pharmacist_messages WHERE id = ?`)
    .get(messageId) as Record<string, unknown>;

  return {
    id: String(updated.id),
    profileId: String(updated.profile_id),
    subject: String(updated.subject),
    body: String(updated.body),
    attachedSummary:
      updated.attached_summary === null ? null : String(updated.attached_summary),
    status: updated.status as PharmacistMessage['status'],
    createdAt: String(updated.created_at),
    repliedAt: updated.replied_at === null ? null : String(updated.replied_at),
    replyBody: updated.reply_body === null ? null : String(updated.reply_body),
    replyPharmacistName:
      updated.reply_pharmacist_name === null
        ? null
        : String(updated.reply_pharmacist_name),
  };
}

export function bookPharmacyAppointment(
  db: Database.Database,
  profileId: string,
  input: {
    appointmentType: string;
    requestedDate: string;
    requestedTime: string;
    notes?: string;
  }
): PharmacyAppointment {
  const exists = db.prepare(`SELECT id FROM profiles WHERE id = ?`).get(profileId);
  if (!exists) {
    throw new ValidationError('Patient profile not found.', 404);
  }
  if (!input.requestedDate || !input.requestedTime) {
    throw new ValidationError('Please pick a date and time for your appointment.');
  }

  const id = `appt_${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();

  db.prepare(
    `INSERT INTO appointments (
      id, profile_id, appointment_type, requested_date, requested_time, notes, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'Confirmed (demo)', ?)`
  ).run(
    id,
    profileId,
    input.appointmentType.trim() || 'Medication timing review',
    input.requestedDate.trim(),
    input.requestedTime.trim(),
    input.notes?.trim() ?? '',
    nowIso
  );

  return {
    id,
    profileId,
    appointmentType: input.appointmentType.trim() || 'Medication timing review',
    requestedDate: input.requestedDate.trim(),
    requestedTime: input.requestedTime.trim(),
    notes: input.notes?.trim() ?? '',
    status: 'Confirmed (demo)',
    createdAt: nowIso,
  };
}
