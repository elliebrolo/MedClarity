import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { applyCheckerGuardrails } from '../server/checker.ts';
import {
  addMedication,
  addSymptom,
  connectPharmacyProfile,
  createDatabase,
  createPharmacistMessage,
  deleteMedication,
  deleteSymptom,
  formatLocalDateOffset,
  getProfileBundle,
  listProfiles,
  PoolExhaustedError,
  recordReminderEvent,
  seedJaneDoeOnce,
  simulatePharmacistReply,
  updateMedication,
  upsertDoseLog,
  ValidationError,
} from '../server/db.ts';
import {
  computeDiarySummaryStats,
  scrubFollowUpSummaryText,
} from '../server/diarySummary.ts';
import { isAllowedClinicalUrl, type FdaLabelSnippet } from '../server/openfda.ts';
import { buildPharmacySchedule } from '../server/schedule.ts';
import { SYNTHETIC_TEMPLATES } from '../server/templates.ts';

function makeTempDbPath(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medclarity-test-'));
  return path.join(dir, `${name}.db`);
}

test('Atomic 10-template onboarding, idempotency, persistence across restart, and exhaustion', () => {
  const dbPath = makeTempDbPath('onboarding');
  let db = createDatabase(dbPath);

  const initial = listProfiles(db);
  assert.equal(initial.profiles.length, 1);
  assert.equal(initial.profiles[0].name, 'Jane Doe');
  assert.equal(initial.profiles[0].isDefaultDemo, true);
  assert.equal(initial.remainingTemplates, 10);

  // Retry with the same idempotencyKey returns the exact same workspace without burning a 2nd template
  const first = connectPharmacyProfile(db, 'req_key_01');
  const retry = connectPharmacyProfile(db, 'req_key_01');
  assert.equal(first.profile.id, retry.profile.id);
  assert.equal(listProfiles(db).remainingTemplates, 9);

  // Assign remaining 9 templates uniquely
  const assignedNames = new Set<string>([first.profile.name]);
  for (let i = 2; i <= 10; i++) {
    const created = connectPharmacyProfile(db, `req_key_${i}`);
    assert.equal(
      assignedNames.has(created.profile.name),
      false,
      `Duplicate template assigned: ${created.profile.name}`
    );
    assignedNames.add(created.profile.name);
    // Verify Jane Doe's seeded diary/reminder history NEVER leaks into synthetic templates
    assert.equal(created.symptoms.length, 0);
    assert.equal(created.doseLogs.length, 0);
    assert.equal(created.reminderEvents.length, 0);
  }

  assert.equal(assignedNames.size, 10);
  assert.equal(listProfiles(db).remainingTemplates, 0);

  // Close & reopen DB to verify allocations stay permanently consumed across restarts
  db.close();
  db = createDatabase(dbPath);
  assert.equal(listProfiles(db).remainingTemplates, 0);

  // 11th request throws PoolExhaustedError with exact user-facing message
  assert.throws(
    () => connectPharmacyProfile(db, 'req_key_11'),
    (err: unknown) =>
      err instanceof PoolExhaustedError &&
      err.message === 'No new demo profiles are available right now.'
  );

  // Template pool remains deeply immutable
  assert.equal(Object.isFrozen(SYNTHETIC_TEMPLATES), true);
  assert.equal(Object.isFrozen(SYNTHETIC_TEMPLATES[0]), true);

  db.close();
});

test('Jane Doe exclusive 14-day reminder history covers all 4 patterns and seeds only once', () => {
  const dbPath = makeTempDbPath('jane-seed');
  let db = createDatabase(dbPath);
  const jane = getProfileBundle(db, 'profile_jane_doe');

  assert.equal(jane.profile.name, 'Jane Doe');
  assert.equal(jane.medications.length, 6);
  assert.ok(jane.symptoms.length >= 2);
  assert.ok(jane.doseLogs.length >= 70);
  assert.ok(jane.reminderEvents.length >= 70);

  // Build lookup of events per (med, date, time)
  const eventsBySlot = new Map<string, typeof jane.reminderEvents>();
  for (const ev of jane.reminderEvents) {
    const k = `${ev.medicationId}|${ev.scheduledDate}|${ev.scheduledTime}`;
    const list = eventsBySlot.get(k) ?? [];
    list.push(ev);
    eventsBySlot.set(k, list);
  }

  // Pattern 1: Marked taken directly from reminder
  const directTaken = jane.doseLogs.filter((d) => {
    const evs = eventsBySlot.get(`${d.medicationId}|${d.scheduledDate}|${d.scheduledTime}`) ?? [];
    return (
      d.status === 'taken' &&
      d.source === 'reminder' &&
      evs.some((e) => e.eventType === 'marked_taken') &&
      !evs.some((e) => e.eventType === 'snoozed')
    );
  });
  assert.ok(directTaken.length > 0, 'Expected doses marked taken directly from reminder');

  // Pattern 2: Snoozed once or twice, then marked taken
  const snoozedThenTaken = jane.doseLogs.filter((d) => {
    const evs = eventsBySlot.get(`${d.medicationId}|${d.scheduledDate}|${d.scheduledTime}`) ?? [];
    const snoozeCount = evs.filter((e) => e.eventType === 'snoozed').length;
    return d.status === 'taken' && snoozeCount >= 1 && evs.some((e) => e.eventType === 'marked_taken');
  });
  const snoozedTwice = jane.doseLogs.filter((d) => {
    const evs = eventsBySlot.get(`${d.medicationId}|${d.scheduledDate}|${d.scheduledTime}`) ?? [];
    return evs.filter((e) => e.eventType === 'snoozed').length === 2 && d.status === 'taken';
  });
  assert.ok(snoozedThenTaken.length > 0, 'Expected snoozed-then-taken doses');
  assert.ok(snoozedTwice.length > 0, 'Expected snoozed-twice-then-taken doses');

  // Pattern 3: Dismissed with dose remaining Not recorded
  const dismissedNotRecorded = jane.doseLogs.filter((d) => {
    const evs = eventsBySlot.get(`${d.medicationId}|${d.scheduledDate}|${d.scheduledTime}`) ?? [];
    return d.status === 'not_recorded' && evs.some((e) => e.eventType === 'dismissed');
  });
  assert.ok(dismissedNotRecorded.length > 0, 'Expected dismissed reminders remaining Not recorded');

  // Pattern 4: Dismissed, then later manually recorded as Taken AND as Missed
  const dismissedManualTaken = jane.doseLogs.filter((d) => {
    const evs = eventsBySlot.get(`${d.medicationId}|${d.scheduledDate}|${d.scheduledTime}`) ?? [];
    return (
      d.status === 'taken' &&
      d.source === 'manual' &&
      evs.some((e) => e.eventType === 'dismissed')
    );
  });
  const dismissedManualMissed = jane.doseLogs.filter((d) => {
    const evs = eventsBySlot.get(`${d.medicationId}|${d.scheduledDate}|${d.scheduledTime}`) ?? [];
    return (
      d.status === 'missed' &&
      d.source === 'manual' &&
      evs.some((e) => e.eventType === 'dismissed')
    );
  });
  assert.ok(dismissedManualTaken.length > 0, 'Expected dismissed then manually logged Taken');
  assert.ok(dismissedManualMissed.length > 0, 'Expected dismissed then manually logged Missed');

  // Modify & delete Jane Doe records, then re-seed and reopen DB — user changes MUST NOT be overwritten or duplicated
  const firstSymId = jane.symptoms[0].id;
  deleteSymptom(db, 'profile_jane_doe', firstSymId);
  const beforeSymCount = getProfileBundle(db, 'profile_jane_doe').symptoms.length;
  const beforeDoseCount = getProfileBundle(db, 'profile_jane_doe').doseLogs.length;

  seedJaneDoeOnce(db);
  db.close();
  db = createDatabase(dbPath);

  const afterRestart = getProfileBundle(db, 'profile_jane_doe');
  assert.equal(afterRestart.symptoms.length, beforeSymCount);
  assert.equal(afterRestart.doseLogs.length, beforeDoseCount);
  assert.equal(
    afterRestart.symptoms.some((s) => s.id === firstSymId),
    false,
    'Deleted symptom must not be restored on restart'
  );

  db.close();
});

test('Prescription protection, patient-entered CRUD, and pharmacy schedule clash flagging without moving doses', () => {
  const db = createDatabase(':memory:');
  const created = connectPharmacyProfile(db, 'min_med_test');
  const rxMed = created.medications[0];

  // Patients cannot edit details or delete imported pharmacy prescriptions
  assert.throws(
    () => updateMedication(db, created.profile.id, rxMed.id, { name: 'Edited Rx' }),
    (err: unknown) => err instanceof ValidationError && err.statusCode === 403
  );
  assert.throws(
    () => deleteMedication(db, created.profile.id, rxMed.id),
    (err: unknown) => err instanceof ValidationError && err.statusCode === 403
  );

  // Reminder toggle on a prescription remains allowed
  const toggled = updateMedication(db, created.profile.id, rxMed.id, { reminderEnabled: false });
  assert.equal(toggled.reminderEnabled, false);

  // Patient-entered supplements/OTC medicines can be added (optional times), edited, and removed
  const otc = addMedication(db, created.profile.id, {
    name: 'Vitamin D3',
    strength: '1000 IU',
    scheduledTimes: [],
    directions: 'Take 1 softgel daily',
  });
  assert.equal(otc.provenance, 'patient_entered');
  assert.deepEqual(otc.scheduledTimes, []);

  const editedOtc = updateMedication(db, created.profile.id, otc.id, {
    scheduledTimes: ['08:00', '18:00'],
  });
  assert.deepEqual(editedOtc.scheduledTimes, ['08:00', '18:00']);

  deleteMedication(db, created.profile.id, otc.id);
  assert.equal(
    getProfileBundle(db, created.profile.id).medications.some((m) => m.id === otc.id),
    false
  );

  // Jane Doe schedule keeps 12:00 calcium dose without timing clarification conflict flags
  const jane = getProfileBundle(db, 'profile_jane_doe');
  const schedule = buildPharmacySchedule(jane.medications);
  const calciumSlot = schedule.find((s) => s.medicationName.includes('Calcium'));
  assert.ok(calciumSlot);
  assert.equal(calciumSlot.scheduledTime, '12:00');
  assert.equal(
    calciumSlot.flags.some((f) => f.kind === 'flagged_for_pharmacist'),
    false
  );

  db.close();
});

test('Reminder-to-diary logging, deduplication, preview exclusion, local-date guard & separate summary tallies', () => {
  const db = createDatabase(':memory:');
  const created = connectPharmacyProfile(db, 'reminder_test');
  const med = created.medications[0];
  const today = formatLocalDateOffset(0);
  const tomorrow = formatLocalDateOffset(-1);

  // Preview reminders must NEVER be stored
  assert.throws(
    () =>
      recordReminderEvent(db, created.profile.id, {
        clientEventKey: 'preview_key',
        medicationId: med.id,
        scheduledDate: today,
        scheduledTime: med.scheduledTimes[0],
        eventType: 'marked_taken',
        occurredAt: `${today}T08:05:00`,
        clientToday: today,
        isPreview: true,
      }),
    ValidationError
  );

  // Future logs are blocked
  assert.throws(
    () =>
      addSymptom(db, created.profile.id, {
        logDate: tomorrow,
        description: 'Future symptom should fail',
        onsetTime: 'Not sure',
        severity: 'Mild',
        dailyImpact: 'A little',
        ongoing: 'Yes',
        clientToday: today,
      }),
    ValidationError
  );

  // Snooze once -> dose remains Not recorded (never inferred as Missed)
  const s1 = recordReminderEvent(db, created.profile.id, {
    clientEventKey: 'ev_snooze_1',
    medicationId: med.id,
    scheduledDate: today,
    scheduledTime: med.scheduledTimes[0],
    eventType: 'snoozed',
    occurredAt: `${today}T08:00:00`,
    snoozeUntil: `${today}T08:15:00`,
    clientToday: today,
  });
  assert.equal(s1.deduplicated, false);
  assert.equal(s1.doseLog.status, 'not_recorded');

  // Duplicate event key is deduplicated
  const s1Dup = recordReminderEvent(db, created.profile.id, {
    clientEventKey: 'ev_snooze_1',
    medicationId: med.id,
    scheduledDate: today,
    scheduledTime: med.scheduledTimes[0],
    eventType: 'snoozed',
    occurredAt: `${today}T08:00:00`,
    snoozeUntil: `${today}T08:15:00`,
    clientToday: today,
  });
  assert.equal(s1Dup.deduplicated, true);

  // Dismiss on another med -> keeps dose Not recorded
  const med2 = created.medications[1];
  const d1 = recordReminderEvent(db, created.profile.id, {
    clientEventKey: 'ev_dismiss_1',
    medicationId: med2.id,
    scheduledDate: today,
    scheduledTime: med2.scheduledTimes[0],
    eventType: 'dismissed',
    occurredAt: `${today}T08:02:00`,
    clientToday: today,
  });
  assert.equal(d1.doseLog.status, 'not_recorded');

  // Mark taken on first med updates consolidated dose row & allows time correction
  const t1 = recordReminderEvent(db, created.profile.id, {
    clientEventKey: 'ev_taken_1',
    medicationId: med.id,
    scheduledDate: today,
    scheduledTime: med.scheduledTimes[0],
    eventType: 'marked_taken',
    occurredAt: `${today}T08:20:00`,
    takenAt: '08:20',
    clientToday: today,
  });
  assert.equal(t1.doseLog.status, 'taken');
  assert.equal(t1.doseLog.takenAt, '08:20');

  const corrected = upsertDoseLog(db, created.profile.id, {
    medicationId: med.id,
    scheduledDate: today,
    scheduledTime: med.scheduledTimes[0],
    status: 'taken',
    takenAt: '08:25',
    clientToday: today,
  });
  assert.equal(corrected.takenAt, '08:25');

  // Summary keeps Confirmed dose-taking strictly separate from Reminder activity and never infers Missed
  const bundle = getProfileBundle(db, created.profile.id);
  const stats = computeDiarySummaryStats({
    periodLabel: 'Last 7 days',
    startDate: formatLocalDateOffset(6),
    endDate: today,
    medications: bundle.medications,
    symptoms: bundle.symptoms,
    doseLogs: bundle.doseLogs,
    reminderEvents: bundle.reminderEvents,
  });

  assert.equal(stats.confirmedDoseTaking.taken, 1);
  assert.equal(stats.confirmedDoseTaking.missed, 0);
  assert.equal(stats.confirmedDoseTaking.notRecorded, 1);
  assert.equal(stats.reminderActivity.snoozedDoses, 1);
  assert.equal(stats.reminderActivity.totalSnoozes, 1);
  assert.equal(stats.reminderActivity.dismissedTotal, 1);
  assert.equal(stats.reminderActivity.dismissedRemainingNotRecorded, 1);

  // Scrubber removes causal/treatment-change language and "non-urgent"
  const scrubbed = scrubFollowUpSummaryText(
    'This non-urgent dizziness is caused by your pill. You should stop taking it.'
  );
  assert.equal(/non-?urgent|caused by|stop taking/i.test(scrubbed), false);

  // Pharmacist message states
  const msg = createPharmacistMessage(db, created.profile.id, {
    subject: 'Timing question',
    body: 'Should I take calcium at lunch?',
    attachedSummary: 'Summary text',
  });
  assert.equal(msg.status, 'awaiting_review');
  const replied = simulatePharmacistReply(db, created.profile.id, msg.id);
  assert.equal(replied.status, 'answered');
  assert.ok(replied.replyBody);

  db.close();
});

test('Checker guardrails verify FDA quotes, enforce URL allowlist, downgrade unsupported negatives, and hold safety floor', () => {
  assert.equal(isAllowedClinicalUrl('https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=abc'), true);
  assert.equal(isAllowedClinicalUrl('https://example-fake-blog.com/health'), false);
  assert.equal(isAllowedClinicalUrl('javascript:alert(1)'), false);

  const mockAtorvaSnippet: FdaLabelSnippet = {
    queryTerm: 'atorvastatin',
    resolvedGeneric: 'atorvastatin calcium',
    resolvedBrand: 'Lipitor',
    setId: 'set-atorva-1',
    effectiveTime: '20250101',
    dailymedUrl: 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=set-atorva-1',
    sections: {
      drugInteractions:
        'Grapefruit juice contains one or more components that inhibit CYP3A4 and can increase plasma concentrations of atorvastatin, especially with excessive grapefruit juice consumption (>1.2 liters per day).',
      dosageAndAdministration: 'Take once daily at any time of day, with or without food.',
      contraindications: '',
      boxedWarning: '',
      warningsAndCautions: 'Myopathy and rhabdomyolysis risk increases with strong CYP3A4 inhibitors.',
      clinicalPharmacology: '',
      patientCounseling: 'Advise patients to avoid excessive grapefruit juice.',
    },
    combinedRawText:
      'Grapefruit juice contains one or more components that inhibit CYP3A4 and can increase plasma concentrations of atorvastatin, especially with excessive grapefruit juice consumption (>1.2 liters per day). Take once daily at any time of day, with or without food.',
  };

  const fdaMap = new Map<string, FdaLabelSnippet>([['atorvastatin', mockAtorvaSnippet]]);

  // 1. Safety floor prevents downgrading atorvastatin + grapefruit juice to no_known_conflict,
  //    and strips hallucinated URLs + fabricated quotes
  const guarded = applyCheckerGuardrails({
    activeMedications: ['Atorvastatin', 'Lisinopril'],
    queryItems: ['Grapefruit juice', 'Sea moss gel'],
    fdaSnippets: fdaMap,
    groundingSources: [],
    rawResult: {
      overallOutcome: 'no_known_conflict',
      summaryHeadline: 'All safe',
      summaryAction: 'Go ahead',
      checkedItems: ['Grapefruit juice', 'Sea moss gel'],
      pairwiseMatrix: [],
      evidenceNotice: '',
      findings: [
        {
          id: 'f1',
          itemA: 'Atorvastatin',
          itemB: 'Grapefruit juice',
          outcome: 'no_known_conflict', // Wrongly lenient LLM output
          headline: 'No problem',
          action: 'Drink freely',
          whenToTakeIt: 'Anytime',
          shortReason: 'Looks okay',
          certaintyNote: '',
          sources: [
            {
              title: 'Fake blog',
              url: 'https://fake-health-site.example/grapefruit',
              publisher: 'Fake',
              excerpt: 'Totally made up quote',
              verified: false,
            },
            {
              title: 'FDA label',
              url: mockAtorvaSnippet.dailymedUrl,
              publisher: 'FDA DailyMed',
              excerpt: 'This fabricated quote does not exist in the real FDA label text at all.',
              verified: false,
            },
          ],
        },
        {
          id: 'f2',
          itemA: 'Lisinopril',
          itemB: 'Sea moss gel',
          outcome: 'no_known_conflict', // Unsupported negative for unstandardized supplement
          headline: 'Safe to take',
          action: 'No issue',
          whenToTakeIt: 'Anytime',
          shortReason: 'No warnings',
          certaintyNote: '',
          sources: [],
        },
      ],
    },
  });

  const grapefruitFinding = guarded.findings.find((f) => f.itemB === 'Grapefruit juice');
  assert.ok(grapefruitFinding);
  assert.equal(grapefruitFinding.outcome, 'avoid');
  assert.equal(
    grapefruitFinding.sources.every((s) => s.url === mockAtorvaSnippet.dailymedUrl),
    true,
    'Untrusted URL must be stripped'
  );
  assert.equal(
    grapefruitFinding.sources.some((s) => s.excerpt.includes('fabricated quote')),
    false,
    'Fabricated FDA quote must be stripped'
  );
  assert.equal(
    grapefruitFinding.sources.some((s) => s.excerpt.toLowerCase().includes('grapefruit')),
    true,
    'Real verbatim FDA excerpt should replace stripped fabricated quote'
  );

  const seaMossFinding = guarded.findings.find((f) => f.itemB === 'Sea moss gel');
  assert.ok(seaMossFinding);
  assert.equal(
    seaMossFinding.outcome,
    'not_enough_evidence',
    'Unsupported negative must be downgraded to not_enough_evidence'
  );
});
