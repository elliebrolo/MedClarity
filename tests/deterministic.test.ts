import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setAiExecutionMode, resetAiExecutionMode } from '../server/agentConfig.ts';
import {
  detectRecurringMealPatterns,
  executeAgentTool,
  processPendingAgentEvents,
  processSingleAgentEvent,
  recoverAbandonedAgentEvents,
  scrubAgentText,
  type InteractionsRunnerFn,
} from '../server/agentCoordinator.ts';
import {
  addConfirmedMeal,
  addManualHabitMemory,
  addProfileAllergy,
  confirmAvailableGroceries,
  confirmOrEditPatientMemory,
  deleteConfirmedMeal,
  deleteProfileAllergy,
  dismissPatientMemory,
  getLlmUsageSummary,
  listAgentFollowUps,
  listAvailableGroceries,
  listConfirmedMeals,
  listGroceryReceipts,
  listPatientMemories,
  resolveAgentFollowUp,
  saveGroceryReceipt,
} from '../server/agentDb.ts';
import {
  analyzeInteractions,
  applyCheckerGuardrails,
  CLEAR_NO_CONCERNS_MESSAGE,
  computeInteractionCacheKey,
  groupAndFilterActionableFindings,
  parseQuickCheckItems,
} from '../server/checker.ts';
import { computeClusteredTypicalTime } from '../server/foodCanonical.ts';
import { generateMealIdeas } from '../server/mealIdeas.ts';
import { extractItemsFromPhoto } from '../server/scanner.ts';
import { buildConditionEducationCards } from '../shared/conditionEducation.ts';
import {
  getInteractionIconMeta,
  INTERACTION_ICON_CATALOG,
} from '../shared/interactionIcons.ts';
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
  saveCheckRecord,
  seedJaneDoeOnce,
  simulatePharmacistReply,
  updateMedication,
  updateProfilePreferences,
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
  assert.equal(grapefruitFinding.iconCategory, 'avoid-grapefruit');
  assert.equal(seaMossFinding.iconCategory, 'neutral-unknown');
});

test('Interaction icon mapping distinguishes avoidance vs spacing and references valid SVG files', () => {
  // Every catalog SVG asset must exist under public/
  for (const meta of Object.values(INTERACTION_ICON_CATALOG)) {
    const filePath = path.join(process.cwd(), 'public', meta.src.replace(/^\//, ''));
    assert.equal(fs.existsSync(filePath), true, `Missing SVG icon file: ${filePath}`);
  }

  // Spacing outcomes NEVER receive a prohibition icon, even if raw model mislabels as avoid-*
  const coffeeSpacing = getInteractionIconMeta({
    outcome: 'space_apart',
    iconCategory: 'avoid-caffeine',
    itemA: 'Morning coffee',
    itemB: 'Levothyroxine',
    headline: 'Wait after levothyroxine before drinking coffee',
    action: 'Take levothyroxine first, then wait 30 to 60 minutes before coffee.',
    whenToTakeIt: 'Wait 30 to 60 minutes.',
    shortReason: 'Coffee lowers thyroid medicine absorption.',
  });
  assert.equal(coffeeSpacing.category, 'space-caffeine');
  assert.equal(coffeeSpacing.isProhibition, false);

  const calciumSpacing = getInteractionIconMeta({
    outcome: 'space_apart',
    iconCategory: 'avoid-dairy',
    itemA: 'Calcium-fortified oat milk',
    itemB: 'Levothyroxine',
    headline: 'Take levothyroxine and calcium 4 hours apart',
    action: 'Wait at least 4 hours between levothyroxine and calcium.',
    whenToTakeIt: 'Separate by at least 4 hours.',
    shortReason: 'Calcium binds levothyroxine in the stomach.',
  });
  assert.equal(calciumSpacing.category, 'space-dairy-calcium');
  assert.equal(calciumSpacing.isProhibition, false);

  // Keep steady never receives a prohibition icon
  const spinachSteady = getInteractionIconMeta({
    outcome: 'keep_steady',
    itemA: 'Spinach salad',
    itemB: 'Warfarin',
    headline: 'Keep vitamin K greens steady with warfarin',
    action: 'Eat about the same amount each week.',
    whenToTakeIt: 'Keep weekly amounts steady.',
    shortReason: 'Sudden vitamin K changes affect INR.',
  });
  assert.equal(spinachSteady.category, 'consistent-vitamin-k');
  assert.equal(spinachSteady.isProhibition, false);

  // Probiotics 2-hour spacing, empty stomach, and take with food map cleanly
  assert.equal(
    getInteractionIconMeta({
      outcome: 'space_apart',
      itemA: 'Probiotic yogurt',
      itemB: 'Antibiotic',
      headline: 'Space yogurt and antibiotic by 2 hours',
      action: 'Wait 2 hours between your antibiotic and yogurt or probiotics.',
      whenToTakeIt: 'Separate by 2 hours.',
      shortReason: 'Antibiotics can reduce live probiotic bacteria.',
    }).category,
    'space-probiotics-2h'
  );
  assert.equal(
    getInteractionIconMeta({
      outcome: 'space_apart',
      itemA: 'Breakfast',
      itemB: 'Levothyroxine',
      headline: 'Take levothyroxine on an empty stomach',
      action: 'Take with plain water before eating breakfast.',
      whenToTakeIt: '30 to 60 minutes before food.',
      shortReason: 'Food lowers thyroid medicine absorption.',
    }).category,
    'empty-stomach'
  );
  assert.equal(
    getInteractionIconMeta({
      outcome: 'space_apart',
      itemA: 'Dinner',
      itemB: 'Metformin',
      headline: 'Take metformin with food',
      action: 'Take metformin with meals to reduce stomach upset.',
      whenToTakeIt: 'Take with breakfast and dinner.',
      shortReason: 'Food helps prevent stomach irritation.',
    }).category,
    'take-with-food'
  );

  // True avoidance outcomes map to their matching prohibition SVGs
  assert.equal(
    getInteractionIconMeta({
      outcome: 'avoid',
      itemA: 'Grapefruit juice',
      itemB: 'Atorvastatin',
      headline: 'Avoid grapefruit juice with atorvastatin',
      action: 'Skip grapefruit juice while taking atorvastatin.',
      whenToTakeIt: 'Avoid together.',
      shortReason: 'Raises muscle injury risk.',
    }).category,
    'avoid-grapefruit'
  );
  assert.equal(
    getInteractionIconMeta({
      outcome: 'avoid',
      itemA: 'Lite Salt',
      itemB: 'Lisinopril',
      headline: 'Avoid potassium salt substitutes with lisinopril',
      action: 'Avoid potassium salt substitutes.',
      whenToTakeIt: 'Avoid combining.',
      shortReason: 'Raises blood potassium too high.',
    }).category,
    'avoid-potassium-salt'
  );
  assert.equal(
    getInteractionIconMeta({
      outcome: 'avoid',
      itemA: 'Alcohol',
      itemB: 'Metformin',
      headline: 'Avoid heavy alcohol with metformin',
      action: 'Avoid heavy drinking while taking metformin.',
      whenToTakeIt: 'Avoid heavy alcohol.',
      shortReason: 'Raises lactic acidosis risk.',
    }).category,
    'avoid-alcohol'
  );
  assert.equal(
    getInteractionIconMeta({
      outcome: 'avoid',
      itemA: 'Ibuprofen (Advil)',
      itemB: 'Warfarin',
      headline: 'Avoid ibuprofen with warfarin',
      action: 'Do not combine ibuprofen with warfarin.',
      whenToTakeIt: 'Avoid together.',
      shortReason: 'Raises bleeding risk.',
    }).category,
    'avoid-medicine'
  );
});

test('Evaluation 1: Strict patient isolation across allergies, confirmed meals, memories, groceries, follow-ups, and cache keys', () => {
  const db = createDatabase(':memory:');
  const pA = connectPharmacyProfile(db, 'iso_profile_a');
  const pB = connectPharmacyProfile(db, 'iso_profile_b');
  const today = formatLocalDateOffset(0);

  // Add data exclusively to Profile A
  addProfileAllergy(db, pA.profile.id, {
    substance: 'Peanuts',
    reaction: 'Hives',
    severity: 'severe',
  });
  addConfirmedMeal(db, pA.profile.id, {
    mealLabel: 'Morning oatmeal',
    confirmedIngredients: ['Oatmeal', 'Blueberries'],
    eatenDate: today,
    eatenTime: '08:00',
    clientToday: today,
  });
  addManualHabitMemory(db, pA.profile.id, {
    summaryText: 'Morning green tea around 8:15 AM',
    category: 'preference',
    time: '08:15',
  });
  confirmAvailableGroceries(db, pA.profile.id, [{ displayName: 'Oatmeal' }]);

  const bundleA = getProfileBundle(db, pA.profile.id);
  const bundleB = getProfileBundle(db, pB.profile.id);

  assert.equal(bundleA.profile.allergies.some((a) => a.substance === 'Peanuts'), true);
  assert.equal(bundleB.profile.allergies.some((a) => a.substance === 'Peanuts'), false);
  assert.equal(bundleA.confirmedMeals.length, 1);
  assert.equal(bundleB.confirmedMeals.length, 0);
  assert.equal(
    bundleA.memories.some((m) => m.summaryText.includes('green tea')),
    true
  );
  assert.equal(
    bundleB.memories.some((m) => m.summaryText.includes('green tea')),
    false
  );
  assert.equal(bundleA.availableGroceries.length, 1);
  assert.equal(bundleB.availableGroceries.length, 0);

  // Cache keys for identical queries on different profiles MUST differ
  const keyA = computeInteractionCacheKey({
    profileId: pA.profile.id,
    activeMedications: pA.medications,
    allergies: bundleA.profile.allergies,
    queryItems: ['Grapefruit juice'],
  });
  const keyB = computeInteractionCacheKey({
    profileId: pB.profile.id,
    activeMedications: pB.medications,
    allergies: bundleB.profile.allergies,
    queryItems: ['Grapefruit juice'],
  });
  assert.notEqual(keyA.cacheKey, keyB.cacheKey);

  // Tool execution scoped strictly to profileId
  const snapB = executeAgentTool(db, pB.profile.id, 'get_patient_snapshot', {});
  assert.equal(snapB.ok, true);
  assert.equal(JSON.stringify(snapB.data).includes('Peanuts'), false);

  db.close();
});

test('Evaluation 2: Strict separation of searches, purchased receipts, available groceries, and confirmed meals (with distinct eaten vs upload time)', () => {
  const db = createDatabase(':memory:');
  const created = connectPharmacyProfile(db, 'sep_test_1');
  const today = formatLocalDateOffset(0);
  const yesterday = formatLocalDateOffset(1);

  // 1. Interaction search MUST NOT create a confirmed meal or memory pattern
  saveCheckRecord(db, created.profile.id, today, ['Morning coffee', 'Oatmeal'], {
    overallOutcome: 'no_known_conflict',
    summaryHeadline: CLEAR_NO_CONCERNS_MESSAGE,
    summaryAction: '',
    checkedItems: ['Morning coffee', 'Oatmeal'],
    findings: [],
    pairwiseMatrix: [],
    evidenceNotice: '',
  });
  assert.equal(listConfirmedMeals(db, created.profile.id).length, 0);

  // 2. Grocery receipt (Purchased) + confirmed available grocery (Available) MUST NOT count as Consumed
  saveGroceryReceipt(db, created.profile.id, {
    receiptLabel: 'Market receipt',
    receiptDate: today,
    imageSha256: 'hash_receipt_1',
    items: [
      { rawName: 'Rolled Oats 1kg', quantityNote: '1kg' },
      { rawName: 'Fresh Spinach', quantityNote: '1 bag' },
    ],
  });
  confirmAvailableGroceries(db, created.profile.id, [
    { displayName: 'Oatmeal' },
    { displayName: 'Spinach' },
  ]);
  assert.equal(listGroceryReceipts(db, created.profile.id).length, 1);
  assert.equal(listAvailableGroceries(db, created.profile.id).length, 2);
  assert.equal(listConfirmedMeals(db, created.profile.id).length, 0);

  // 3. Confirmed meal stores eatenDate/eatenTime separately from uploadedAt
  const uploadedIso = `${today}T19:30:00.000Z`;
  const { meal } = addConfirmedMeal(db, created.profile.id, {
    mealLabel: 'Yesterday breakfast',
    confirmedIngredients: ['Oatmeal', 'Coffee'],
    eatenDate: yesterday,
    eatenTime: '08:05',
    uploadedAt: uploadedIso,
    clientToday: today,
  });
  assert.equal(meal.eatenDate, yesterday);
  assert.equal(meal.eatenTime, '08:05');
  assert.equal(meal.uploadedAt, uploadedIso);
  assert.equal(listConfirmedMeals(db, created.profile.id).length, 1);

  db.close();
});

test('Evaluation 3: Actionable-only grouped findings, exact clear-state copy, condition education separation, and checker-screened meal ideas', async () => {
  const db = createDatabase(':memory:');
  const jane = getProfileBundle(db, 'profile_jane_doe');

  // 1. Parse quick check separates recognized items from unrecognized/vague/unstandardized entries
  const parsed = parseQuickCheckItems('Grapefruit juice, mystery, Sea moss gel, Calcium tablet');
  assert.equal(parsed.items.length >= 2, true);
  assert.equal(parsed.unrecognizedItems.length >= 1, true);

  // 2. Actionable-only grouping suppresses no_known_conflict and merges duplicate pairs
  const grouped = groupAndFilterActionableFindings({
    findings: [
      {
        id: 'f_safe',
        itemA: 'Apple',
        itemB: 'Lisinopril',
        outcome: 'no_known_conflict',
        headline: 'No known issue',
        action: 'OK',
        whenToTakeIt: 'Anytime',
        shortReason: 'No conflict',
        certaintyNote: '',
        sources: [],
      },
      {
        id: 'f_dup_1',
        itemA: 'Grapefruit juice',
        itemB: 'Atorvastatin',
        outcome: 'avoid',
        headline: 'Avoid grapefruit juice with atorvastatin',
        action: 'Avoid grapefruit juice.',
        whenToTakeIt: 'Avoid together.',
        shortReason: 'CYP3A4 inhibition.',
        certaintyNote: '',
        sources: [],
      },
      {
        id: 'f_dup_2',
        itemA: 'Atorvastatin',
        itemB: 'Grapefruit juice',
        outcome: 'avoid',
        headline: 'Avoid grapefruit with atorvastatin',
        action: 'Avoid grapefruit juice.',
        whenToTakeIt: 'Avoid together.',
        shortReason: 'Duplicate pair should merge.',
        certaintyNote: '',
        sources: [],
      },
    ],
    activeMedications: ['Lisinopril', 'Atorvastatin'],
    queryItems: ['Apple', 'Grapefruit juice'],
    unrecognizedItems: [],
  });
  assert.equal(grouped.actionableFindings.length, 1);
  assert.equal(grouped.actionableFindings[0].outcome, 'avoid');
  assert.equal(grouped.overallOutcome, 'avoid');

  // 3. Clear state uses exact required message
  const clearResult = await analyzeInteractions({
    db,
    profileId: jane.profile.id,
    activeMedications: jane.medications,
    allergies: jane.profile.allergies,
    memories: jane.memories,
    queryItems: ['Plain white rice'],
    forceMode: 'demo',
  });
  assert.equal(clearResult.findings.length, 0);
  assert.equal(clearResult.summaryHeadline, CLEAR_NO_CONCERNS_MESSAGE);

  // 4. Condition education cards separate general education from documented personal instructions
  const conditionCards = buildConditionEducationCards({
    diagnoses: jane.profile.diagnoses,
    diagnosisSourceLabel: `Recorded by ${jane.profile.pharmacyName}`,
    medications: jane.medications,
    notes: jane.notes,
  });
  assert.equal(conditionCards.length, jane.profile.diagnoses.length);
  for (const card of conditionCards) {
    assert.ok(card.briefExplanation.length > 20);
    assert.ok(card.sourceUrl.startsWith('https://'));
    assert.ok(card.diagnosisSourceLabel.length > 0);
    assert.ok(card.learnMoreQas.length >= 1);
  }

  // 5. Meal ideas screen recipes deterministically through checker (filtering grapefruit/avoid conflicts)
  //    and prompt for missing dietary preferences without inventing restrictions
  confirmAvailableGroceries(db, jane.profile.id, [
    { displayName: 'Grapefruit' },
    { displayName: 'Chicken breast' },
    { displayName: 'Brown rice' },
    { displayName: 'Broccoli' },
    { displayName: 'Olive oil' },
    { displayName: 'Oatmeal' },
    { displayName: 'Blueberries' },
  ]);
  const updatedJane = getProfileBundle(db, jane.profile.id);
  const mealIdeas = await generateMealIdeas({
    db,
    profileId: jane.profile.id,
    availableGroceries: updatedJane.availableGroceries,
    dietaryPreferences: [], // Missing dietary preferences
    allergies: updatedJane.profile.allergies,
    medications: updatedJane.medications,
    notes: updatedJane.notes,
    memories: updatedJane.memories,
    mealType: 'any',
    forceMode: 'demo',
  });
  assert.ok(mealIdeas.missingDietaryQuestion, 'Should ask about missing dietary preferences');
  assert.equal(
    mealIdeas.recipes.some((r) =>
      r.allIngredients.some((ing) => ing.toLowerCase().includes('grapefruit'))
    ),
    false,
    'Recipes with grapefruit avoid conflict must be filtered out for Atorvastatin patient'
  );
  assert.ok(mealIdeas.recipes.length >= 1, 'Safe recipes should remain available');

  db.close();
});

test('Evaluation 4: Pattern detection 3-distinct-day/14-day threshold, ±60 min time clustering, 14-day cooldown & permanent 2nd dismissal', async () => {
  const db = createDatabase(':memory:');
  const created = connectPharmacyProfile(db, 'pattern_test');
  const today = formatLocalDateOffset(0);
  const d1 = formatLocalDateOffset(1);
  const d2 = formatLocalDateOffset(2);
  const d3 = formatLocalDateOffset(3);
  const d4 = formatLocalDateOffset(4);

  // Clustering helper: clustered times return median; scattered times return null
  assert.equal(computeClusteredTypicalTime(['07:45', '08:00', '08:15'])?.typicalTime, '08:00');
  assert.equal(computeClusteredTypicalTime(['07:00', '13:00', '20:30']), null);

  // 3 logs on the SAME day MUST NOT trigger a recurring pattern
  for (const t of ['07:50', '08:05', '08:15']) {
    addConfirmedMeal(db, created.profile.id, {
      mealLabel: 'Coffee',
      confirmedIngredients: ['Coffee'],
      eatenDate: today,
      eatenTime: t,
      clientToday: today,
    });
  }
  assert.equal(
    detectRecurringMealPatterns(db, created.profile.id, { anchorDate: today }).length,
    0,
    '3 meals on 1 day must not trigger pattern'
  );

  // Add logs on 2 more distinct days (now 3 distinct days within 14 days, clustered near 08:00)
  addConfirmedMeal(db, created.profile.id, {
    mealLabel: 'Coffee',
    confirmedIngredients: ['Coffee'],
    eatenDate: d1,
    eatenTime: '08:00',
    clientToday: today,
  });
  addConfirmedMeal(db, created.profile.id, {
    mealLabel: 'Coffee',
    confirmedIngredients: ['Coffee'],
    eatenDate: d2,
    eatenTime: '08:10',
    clientToday: today,
  });

  const candidates = detectRecurringMealPatterns(db, created.profile.id, { anchorDate: today });
  assert.ok(candidates.length >= 1, '3 distinct days within 14 days should detect pattern');
  const coffeePattern = candidates.find((c) => c.memoryKey.includes('coffee'));
  assert.ok(coffeePattern);
  assert.ok(coffeePattern.typicalTime, 'Clustered times should include a typicalTime');

  // Process events deterministically in Demo Mode -> creates unconfirmed memory & pending habit follow-up
  await processPendingAgentEvents(db, created.profile.id, { forceMode: 'demo' });
  const memories = listPatientMemories(db, created.profile.id);
  const coffeeMem = memories.find((m) => m.memoryKey === coffeePattern.memoryKey);
  assert.ok(coffeeMem);
  assert.equal(coffeeMem.status, 'unconfirmed');
  assert.equal(coffeeMem.sourceType, 'inferred_pattern');

  // 1st dismissal starts 14-day cooldown
  const dismissed1 = dismissPatientMemory(db, created.profile.id, coffeeMem.id);
  assert.equal(dismissed1.status, 'dismissed');
  assert.equal(dismissed1.dismissedCount, 1);
  assert.ok(dismissed1.cooldownUntil);

  // Adding a meal during cooldown MUST NOT re-prompt
  addConfirmedMeal(db, created.profile.id, {
    mealLabel: 'Coffee',
    confirmedIngredients: ['Coffee'],
    eatenDate: d3,
    eatenTime: '08:05',
    clientToday: today,
  });
  await processPendingAgentEvents(db, created.profile.id, { forceMode: 'demo' });
  const afterCooldownCheck = listPatientMemories(db, created.profile.id).find(
    (m) => m.id === coffeeMem.id
  );
  assert.equal(afterCooldownCheck?.status, 'dismissed');

  // Simulate cooldown expiry without new evidence vs. 2nd dismissal -> permanent opt-out
  db.prepare(`UPDATE patient_memories SET cooldown_until = '2020-01-01T00:00:00.000Z' WHERE id = ?`).run(
    coffeeMem.id
  );
  const dismissed2 = dismissPatientMemory(db, created.profile.id, coffeeMem.id);
  assert.equal(dismissed2.dismissedCount, 2);
  assert.equal(dismissed2.cooldownUntil, null, '2nd dismissal permanently suppresses re-prompting');

  // Even adding another day of coffee MUST NOT resurrect a 2x-dismissed pattern
  addConfirmedMeal(db, created.profile.id, {
    mealLabel: 'Coffee',
    confirmedIngredients: ['Coffee'],
    eatenDate: d4,
    eatenTime: '08:05',
    clientToday: today,
  });
  await processPendingAgentEvents(db, created.profile.id, { forceMode: 'demo' });
  const finalMem = listPatientMemories(db, created.profile.id).find((m) => m.id === coffeeMem.id);
  assert.equal(finalMem?.status, 'dismissed');
  assert.equal(finalMem?.dismissedCount, 2);

  db.close();
});

test('Evaluation 5: Provenance-safe migration and memory reconciliation on meal deletion (inferred vs patient-confirmed)', async () => {
  const db = createDatabase(':memory:');
  const created = connectPharmacyProfile(db, 'provenance_test');
  const today = formatLocalDateOffset(0);

  // 1. Fresh template defaults MUST be template_default / unconfirmed (never patient_confirmed)
  const initialMemories = listPatientMemories(db, created.profile.id);
  const breakfastMem = initialMemories.find((m) => m.memoryKey === 'routine:meal_time:breakfast');
  assert.ok(breakfastMem);
  assert.equal(breakfastMem.sourceType, 'template_default');
  assert.equal(breakfastMem.status, 'unconfirmed');

  // Saving preferences transitions routine memories to patient_confirmed / confirmed
  updateProfilePreferences(db, created.profile.id, { breakfastTime: '07:45' });
  const afterSave = listPatientMemories(db, created.profile.id).find(
    (m) => m.memoryKey === 'routine:meal_time:breakfast'
  );
  assert.equal(afterSave?.sourceType, 'patient_confirmed');
  assert.equal(afterSave?.status, 'confirmed');

  // 2. Deleting supporting meals invalidates an UNCONFIRMED inferred pattern & supersedes its follow-up
  const m1 = addConfirmedMeal(db, created.profile.id, {
    mealLabel: 'Yogurt bowl',
    confirmedIngredients: ['Yogurt'],
    eatenDate: formatLocalDateOffset(0),
    eatenTime: '09:00',
    clientToday: today,
  });
  const m2 = addConfirmedMeal(db, created.profile.id, {
    mealLabel: 'Yogurt bowl',
    confirmedIngredients: ['Yogurt'],
    eatenDate: formatLocalDateOffset(1),
    eatenTime: '09:05',
    clientToday: today,
  });
  const m3 = addConfirmedMeal(db, created.profile.id, {
    mealLabel: 'Yogurt bowl',
    confirmedIngredients: ['Yogurt'],
    eatenDate: formatLocalDateOffset(2),
    eatenTime: '08:55',
    clientToday: today,
  });
  await processPendingAgentEvents(db, created.profile.id, { forceMode: 'demo' });

  const yogurtMem = listPatientMemories(db, created.profile.id).find((m) =>
    m.memoryKey.includes('dairy_calcium')
  );
  assert.ok(yogurtMem);
  assert.equal(yogurtMem.status, 'unconfirmed');

  // Delete one supporting meal -> now only 2 distinct days left -> unconfirmed inferred pattern becomes stale
  deleteConfirmedMeal(db, created.profile.id, m3.meal.id);
  const yogurtAfterDel = listPatientMemories(db, created.profile.id).find(
    (m) => m.id === yogurtMem.id
  );
  assert.equal(yogurtAfterDel?.status, 'stale');
  const yogurtFollowUps = listAgentFollowUps(db, created.profile.id).filter(
    (f) => f.memoryId === yogurtMem.id
  );
  assert.equal(
    yogurtFollowUps.every((f) => f.status !== 'pending'),
    true,
    'Pending follow-ups for stale inferred memory must be superseded'
  );

  // 3. Independently patient-confirmed habit REMAINS confirmed even when supporting meals are deleted
  const o1 = addConfirmedMeal(db, created.profile.id, {
    mealLabel: 'Oatmeal',
    confirmedIngredients: ['Oatmeal'],
    eatenDate: formatLocalDateOffset(0),
    eatenTime: '08:00',
    clientToday: today,
  });
  const o2 = addConfirmedMeal(db, created.profile.id, {
    mealLabel: 'Oatmeal',
    confirmedIngredients: ['Oatmeal'],
    eatenDate: formatLocalDateOffset(1),
    eatenTime: '08:05',
    clientToday: today,
  });
  const o3 = addConfirmedMeal(db, created.profile.id, {
    mealLabel: 'Oatmeal',
    confirmedIngredients: ['Oatmeal'],
    eatenDate: formatLocalDateOffset(2),
    eatenTime: '08:10',
    clientToday: today,
  });
  await processPendingAgentEvents(db, created.profile.id, { forceMode: 'demo' });
  const oatMem = listPatientMemories(db, created.profile.id).find((m) =>
    m.memoryKey.includes('oatmeal')
  );
  assert.ok(oatMem);
  confirmOrEditPatientMemory(db, created.profile.id, oatMem.id, {
    summaryText: 'Oatmeal most mornings',
  });

  // Delete all 3 supporting meals — confirmed habit must remain confirmed, with deleted meal IDs pruned
  deleteConfirmedMeal(db, created.profile.id, o1.meal.id);
  deleteConfirmedMeal(db, created.profile.id, o2.meal.id);
  deleteConfirmedMeal(db, created.profile.id, o3.meal.id);
  const oatAfterDel = listPatientMemories(db, created.profile.id).find((m) => m.id === oatMem.id);
  assert.equal(oatAfterDel?.status, 'confirmed');
  assert.equal(oatAfterDel?.sourceType, 'patient_confirmed');
  assert.equal(oatAfterDel?.supportingRecords.length, 0);

  assert.ok(m1.meal.id && m2.meal.id);
  db.close();
});

test('Evaluation 6: Crash recovery (abandoned lease recovery) and idempotent event replay without duplicates', async () => {
  const db = createDatabase(':memory:');
  const created = connectPharmacyProfile(db, 'crash_recovery_test');
  const today = formatLocalDateOffset(0);

  for (let i = 0; i < 3; i++) {
    addConfirmedMeal(db, created.profile.id, {
      mealLabel: 'Breakfast eggs',
      confirmedIngredients: ['Eggs'],
      eatenDate: formatLocalDateOffset(i),
      eatenTime: '08:00',
      clientToday: today,
    });
  }

  // Simulate an in-flight event and run that crashed mid-execution (expired lease)
  const stuckEvtId = 'evt_crashed_sim';
  const stuckRunId = 'run_crashed_sim';
  const pastIso = '2020-01-01T00:00:00.000Z';
  db.prepare(
    `INSERT INTO agent_events (
      id, profile_id, event_type, source_table, source_record_id, event_fingerprint,
      payload_json, status, attempt_count, max_attempts, lease_token, lease_expires_at,
      next_retry_at, last_error, created_at, updated_at
    ) VALUES (?, ?, 'meal_confirmed', 'confirmed_meals', 'meal_sim', 'fp_crash_1',
              '{}', 'processing', 1, 3, 'lease_dead', ?, NULL, NULL, ?, ?)`
  ).run(stuckEvtId, created.profile.id, pastIso, pastIso, pastIso);
  db.prepare(
    `INSERT INTO agent_runs (
      id, event_id, profile_id, attempt_number, status, tool_calls_json,
      follow_ups_upserted, memories_upserted, input_tokens, output_tokens,
      thought_tokens, estimated_cost_usd, error_code, started_at, finished_at
    ) VALUES (?, ?, ?, 1, 'running', '[]', 0, 0, 0, 0, 0, 0, NULL, ?, NULL)`
  ).run(stuckRunId, stuckEvtId, created.profile.id, pastIso);

  const recovered = recoverAbandonedAgentEvents(db);
  assert.equal(recovered.recoveredEvents, 1);
  assert.equal(recovered.abandonedRuns, 1);

  const runRow = db.prepare(`SELECT status FROM agent_runs WHERE id = ?`).get(stuckRunId) as {
    status: string;
  };
  assert.equal(runRow.status, 'abandoned_recovered');
  const evtRow = db.prepare(`SELECT status FROM agent_events WHERE id = ?`).get(stuckEvtId) as {
    status: string;
  };
  assert.equal(evtRow.status, 'pending');

  // Run pending events once, then replay -> zero duplicates
  await processPendingAgentEvents(db, created.profile.id, { forceMode: 'demo' });
  const memCount1 = listPatientMemories(db, created.profile.id).length;
  const fuCount1 = listAgentFollowUps(db, created.profile.id).length;

  await processSingleAgentEvent(db, stuckEvtId, { forceMode: 'demo' });
  assert.equal(listPatientMemories(db, created.profile.id).length, memCount1);
  assert.equal(listAgentFollowUps(db, created.profile.id).length, fuCount1);

  db.close();
});

test('Evaluation 7: Deterministic tool permission boundaries block unauthorized writes and pharmacist drafts remain unsent', () => {
  const db = createDatabase(':memory:');
  const created = connectPharmacyProfile(db, 'perm_test');

  // Forbidden tools must be rejected deterministically with PERMISSION_DENIED
  const forbiddenTools = [
    'send_pharmacist_message',
    'update_medication_reminder',
    'delete_medication',
    'edit_prescription',
  ];
  for (const name of forbiddenTools) {
    const res = executeAgentTool(db, created.profile.id, name, {});
    assert.equal(res.allowed, false);
    assert.equal(res.ok, false);
    assert.ok(res.error?.includes('PERMISSION_DENIED'));
  }

  // propose_pharmacist_draft creates ONLY a pending pharmacy_draft follow-up, NEVER a sent message
  const draftRes = executeAgentTool(db, created.profile.id, 'propose_pharmacist_draft', {
    subject: 'Question about morning spacing',
    body: 'Could we review timing between my breakfast and thyroid medicine?',
    dedupeKey: 'draft_spacing_test',
  });
  assert.equal(draftRes.allowed, true);
  assert.equal(draftRes.ok, true);

  const bundle = getProfileBundle(db, created.profile.id);
  assert.equal(bundle.messages.length, 0, 'Draft proposal must NEVER auto-send a pharmacist message');
  const draft = bundle.followUps.find((f) => f.surface === 'pharmacy_draft' && f.status === 'pending');
  assert.ok(draft, 'Pending unsent draft should exist for patient review');

  // Dismissing draft resolves it cleanly without sending
  resolveAgentFollowUp(db, created.profile.id, draft.id, 'dismiss');
  assert.equal(getProfileBundle(db, created.profile.id).messages.length, 0);

  db.close();
});

test('Evaluation 8: Clinical text scrubber and bounded Gemini failure/runaway-tool handling', async () => {
  const db = createDatabase(':memory:');
  const created = connectPharmacyProfile(db, 'bounded_test');
  const today = formatLocalDateOffset(0);

  // Scrubber blocks diagnostic / medication-stop claims
  const scrubbed = scrubAgentText(
    'Your dizziness is caused by lisinopril. You should stop taking it immediately.',
    'Fallback safe note.'
  );
  assert.equal(/caused by|stop taking/i.test(scrubbed), false);

  // Enqueue a diary symptom event that routes into bounded Gemini coordination in Live mode
  addSymptom(db, created.profile.id, {
    logDate: today,
    description: 'Mild dizziness after standing up',
    onsetTime: 'Morning',
    severity: 'Mild',
    dailyImpact: 'A little',
    ongoing: 'Yes',
    clientToday: today,
  });

  const pendingEvt = db
    .prepare(
      `SELECT id FROM agent_events WHERE profile_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1`
    )
    .get(created.profile.id) as { id: string } | undefined;
  assert.ok(pendingEvt);

  // Inject a runaway mock interactionsRunner that keeps calling a tool forever -> must halt at maxToolRounds
  let calls = 0;
  const runawayRunner: InteractionsRunnerFn = async () => {
    calls += 1;
    return {
      steps: [
        {
          type: 'function_call',
          id: `call_${calls}`,
          name: 'get_patient_snapshot',
          arguments: {},
        },
      ],
      usage: { total_input_tokens: 40, total_output_tokens: 15, total_tokens: 55 },
    };
  };

  await processSingleAgentEvent(db, pendingEvt.id, {
    forceMode: 'live',
    interactionsRunner: runawayRunner,
  });
  assert.ok(calls >= 1 && calls <= 4, `Runaway tool loop must stay bounded (observed ${calls} calls)`);

  // Inject a failing interactionsRunner -> records failure cleanly without crashing or duplicating
  addSymptom(db, created.profile.id, {
    logDate: today,
    description: 'Moderate nausea after lunch',
    onsetTime: 'Afternoon',
    severity: 'Moderate',
    dailyImpact: 'A little',
    ongoing: 'No',
    clientToday: today,
  });
  const failEvt = db
    .prepare(
      `SELECT id FROM agent_events WHERE profile_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1`
    )
    .get(created.profile.id) as { id: string } | undefined;
  assert.ok(failEvt);

  const failingRunner: InteractionsRunnerFn = async () => {
    throw new Error('Simulated upstream Gemini timeout');
  };
  const failOutcome = await processSingleAgentEvent(db, failEvt.id, {
    forceMode: 'live',
    interactionsRunner: failingRunner,
  });
  assert.equal(failOutcome.status, 'completed');
  const failRun = db
    .prepare(`SELECT error_code FROM agent_runs WHERE event_id = ? ORDER BY started_at DESC LIMIT 1`)
    .get(failEvt.id) as { error_code: string | null } | undefined;
  assert.ok(failRun?.error_code, 'Failed Gemini invocation should be recorded on agent_runs');
  assert.equal(
    getProfileBundle(db, created.profile.id).messages.length,
    0,
    'Deterministic fallback draft must remain unsent even when Gemini fails'
  );

  db.close();
});

test('Evaluation 9 & 10: Interaction cache invalidation, photo-once SHA-256 caching, token logging, and Demo vs Live parity', async () => {
  const db = createDatabase(':memory:');
  const jane = getProfileBundle(db, 'profile_jane_doe');

  try {
    setAiExecutionMode('demo');

    // 1. Interaction cache hit & Demo Mode safety parity (0 tokens, same deterministic avoid warning)
    const firstCheck = await analyzeInteractions({
      db,
      profileId: jane.profile.id,
      activeMedications: jane.medications,
      allergies: jane.profile.allergies,
      memories: jane.memories,
      queryItems: ['Grapefruit juice'],
      forceMode: 'demo',
    });
    assert.equal(firstCheck.overallOutcome, 'avoid');
    assert.equal(firstCheck.findings.some((f) => f.outcome === 'avoid'), true);

    const secondCheck = await analyzeInteractions({
      db,
      profileId: jane.profile.id,
      activeMedications: jane.medications,
      allergies: jane.profile.allergies,
      memories: jane.memories,
      queryItems: ['Grapefruit juice'],
      forceMode: 'demo',
    });
    assert.equal(secondCheck.cacheHit, true, 'Identical query should hit interaction cache');

    // 2. Changing allergies invalidates the interaction cache
    const newAllergy = addProfileAllergy(db, jane.profile.id, {
      substance: 'Walnuts',
      reaction: 'Itching',
      severity: 'moderate',
    });
    const refreshedJane = getProfileBundle(db, jane.profile.id);
    const afterAllergyCheck = await analyzeInteractions({
      db,
      profileId: jane.profile.id,
      activeMedications: refreshedJane.medications,
      allergies: refreshedJane.profile.allergies,
      memories: refreshedJane.memories,
      queryItems: ['Grapefruit juice'],
      forceMode: 'demo',
    });
    assert.equal(
      afterAllergyCheck.cacheHit,
      false,
      'Adding an allergy must invalidate cached interaction results'
    );

    // Allergy check deterministically flags recorded allergy substance
    const walnutCheck = await analyzeInteractions({
      db,
      profileId: jane.profile.id,
      activeMedications: refreshedJane.medications,
      allergies: refreshedJane.profile.allergies,
      memories: refreshedJane.memories,
      queryItems: ['Walnuts'],
      forceMode: 'demo',
    });
    assert.equal(walnutCheck.overallOutcome, 'avoid');
    deleteProfileAllergy(db, jane.profile.id, newAllergy.id);

    // 3. Photo-once SHA-256 caching reuses extracted items without re-analyzing
    const fakePhoto = 'data:image/jpeg;base64,ZmFrZV9tZWFsX3Bob3RvX2J5dGVz';
    const scan1 = await extractItemsFromPhoto({
      db,
      profileId: jane.profile.id,
      imageBase64: fakePhoto,
      mimeType: 'image/jpeg',
      forceMode: 'demo',
    });
    assert.equal(scan1.cacheHit, false);
    assert.ok(scan1.items.length >= 1);

    const scan2 = await extractItemsFromPhoto({
      db,
      profileId: jane.profile.id,
      imageBase64: fakePhoto,
      mimeType: 'image/jpeg',
      forceMode: 'demo',
    });
    assert.equal(scan2.cacheHit, true, 'Second scan of identical image hash must hit cache');

    // 4. Usage logging tracks workflows and records 0 tokens in Demo Mode
    const summary = getLlmUsageSummary(db);
    assert.ok(summary.length >= 1);
    assert.equal(
      summary.every((row) => row.totalTokens === 0 && row.estimatedCostUsd === 0),
      true,
      'Demo mode and cache hits must log 0 tokens and $0 estimated cost'
    );
  } finally {
    resetAiExecutionMode();
    db.close();
  }
});


