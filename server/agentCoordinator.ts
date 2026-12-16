import Database from 'better-sqlite3';
import crypto from 'crypto';
import type {
  AgentFollowUpSurface,
  AgentFollowUpType,
  ConfirmedMeal,
  LlmExecutionType,
  MemoryCategory,
  PatientMemory,
  SupportingRecordRef,
} from '../shared/types.ts';
import { estimateCostUsd, getAgentConfig, getAiExecutionMode } from './agentConfig.ts';
import {
  listAgentFollowUps,
  listConfirmedMeals,
  listPatientMemories,
  logLlmUsage,
  parseAllergiesJson,
  upsertInferredMemory,
  upsertPendingFollowUp,
  type AgentEventRow,
} from './agentDb.ts';
import { runDeterministicSafetyCheckOnly } from './checker.ts';
import {
  canonicalizeFoodItem,
  computeClusteredTypicalTime,
  subtractDaysFromLocalDate,
} from './foodCanonical.ts';
import { GEMINI_MODEL, getGeminiClient } from './gemini.ts';

export interface PatternCandidate {
  memoryKey: string;
  category: MemoryCategory;
  canonicalKey: string;
  itemLabel: string;
  mealSlot: string;
  distinctDates: string[];
  supportingRecords: SupportingRecordRef[];
  typicalTime: string | null;
  timeSpreadMinutes: number | null;
  summaryText: string;
  hasInteractingMedication: boolean;
  interactingMedNames: string[];
  isNewEvidenceAfterDismissal: boolean;
}

export interface AgentToolCallLog {
  round: number;
  toolName: string;
  allowed: boolean;
  ok: boolean;
  error?: string;
}

export interface InteractionsStepLike {
  type?: string;
  id?: string;
  name?: string;
  arguments?: Record<string, unknown>;
  text?: string;
}

export interface InteractionsResponseLike {
  steps?: InteractionsStepLike[];
  outputs?: Array<{ type?: string; text?: string }>;
  usage?: {
    total_input_tokens?: number;
    total_output_tokens?: number;
    total_thought_tokens?: number;
    total_cached_tokens?: number;
    total_tokens?: number;
  };
}

export type InteractionsRunnerFn = (
  payload: Record<string, unknown>
) => Promise<InteractionsResponseLike>;

export interface ProcessAgentOptions {
  forceMode?: 'live' | 'demo';
  nowIso?: string;
  interactionsRunner?: InteractionsRunnerFn;
}

const ALLOWED_AGENT_TOOLS = new Set([
  'get_patient_snapshot',
  'get_recent_confirmed_meals',
  'get_recent_dose_and_diary',
  'check_interactions_deterministic',
  'get_existing_memories_and_followups',
  'propose_inferred_memory',
  'propose_follow_up',
  'propose_pharmacist_draft',
]);

const FORBIDDEN_CLINICAL_PATTERNS = [
  /\bstop taking\b/i,
  /\bdiscontinue your\b/i,
  /\bdouble your dose\b/i,
  /\bchange your dose\b/i,
  /\byou have (a |an )?(diagnosis|disease|infection)\b/i,
];

/**
 * Deterministic clinical scrubber ensuring agent-proposed copy never issues
 * unauthorized diagnostic or prescription-change instructions.
 */
export function scrubAgentText(text: string, fallback: string): string {
  const cleaned = text.trim().replace(/\s+/g, ' ');
  if (!cleaned) return fallback;
  if (FORBIDDEN_CLINICAL_PATTERNS.some((re) => re.test(cleaned))) {
    return fallback;
  }
  return cleaned.slice(0, 420);
}

/**
 * Boot-time and periodic crash-recovery sweep:
 * - Marks any orphaned `running` rows in `agent_runs` as `abandoned_recovered`
 * - Requeues expired `processing` events if attempts remain, or marks `failed_permanent`
 */
export function recoverAbandonedAgentEvents(
  db: Database.Database,
  nowIso = new Date().toISOString()
): { recoveredEvents: number; failedPermanent: number; abandonedRuns: number } {
  let recoveredEvents = 0;
  let failedPermanent = 0;
  let abandonedRuns = 0;

  const txn = db.transaction(() => {
    const expiredEvents = db
      .prepare(
        `SELECT * FROM agent_events
         WHERE status = 'processing' AND (lease_expires_at IS NULL OR lease_expires_at <= ?)`
      )
      .all(nowIso) as AgentEventRow[];

    for (const evt of expiredEvents) {
      const runUpdate = db
        .prepare(
          `UPDATE agent_runs
           SET status = 'abandoned_recovered', error_code = 'LEASE_EXPIRED', finished_at = ?
           WHERE event_id = ? AND status = 'running'`
        )
        .run(nowIso, evt.id);
      abandonedRuns += runUpdate.changes;

      if (evt.attempt_count >= evt.max_attempts) {
        db.prepare(
          `UPDATE agent_events
           SET status = 'failed_permanent', lease_token = NULL, lease_expires_at = NULL,
               last_error = 'Abandoned after max attempts', updated_at = ?
           WHERE id = ?`
        ).run(nowIso, evt.id);
        failedPermanent += 1;
      } else {
        db.prepare(
          `UPDATE agent_events
           SET status = 'pending', lease_token = NULL, lease_expires_at = NULL,
               next_retry_at = ?, last_error = 'Recovered from expired lease', updated_at = ?
           WHERE id = ?`
        ).run(nowIso, nowIso, evt.id);
        recoveredEvents += 1;
      }
    }

    // Also close any stray running agent_runs whose event is no longer processing
    const strayRuns = db
      .prepare(
        `UPDATE agent_runs
         SET status = 'abandoned_recovered', error_code = 'PROCESS_RESTART', finished_at = ?
         WHERE status = 'running' AND event_id IN (
           SELECT id FROM agent_events WHERE status != 'processing'
         )`
      )
      .run(nowIso);
    abandonedRuns += strayRuns.changes;
  });

  txn();
  return { recoveredEvents, failedPermanent, abandonedRuns };
}

/**
 * Deterministic recurring meal-habit detector:
 * - Strictly reads `confirmed_meals` ONLY (never `checks`, never `grocery_receipts`, never `available_groceries`).
 * - Requires >= 3 confirmed meals sharing canonical food/beverage key OR meal slot on >= 3 DISTINCT calendar days
 *   within a rolling 14-day window [anchorDate - 13 days, anchorDate].
 * - Computes typical clock time ONLY if >= 3 entries cluster within +/- 60 min of median (rounded to 15 min).
 * - Enforces 14-day dismissal cooldown + new-evidence gate (>= 3 new distinct-day meals after dismissedAt
 *   OR a newly added interacting medication after dismissedAt) + permanent suppression after 2nd dismissal.
 */
export function detectRecurringMealPatterns(
  db: Database.Database,
  profileId: string,
  options?: { anchorDate?: string; nowIso?: string }
): PatternCandidate[] {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const meals = listConfirmedMeals(db, profileId, 120);
  if (meals.length < 3) return [];

  const anchorDate =
    options?.anchorDate ??
    meals.reduce((latest, m) => (m.eatenDate > latest ? m.eatenDate : latest), meals[0].eatenDate);
  const windowStart = subtractDaysFromLocalDate(anchorDate, 13);

  const windowMeals = meals.filter(
    (m) => m.eatenDate >= windowStart && m.eatenDate <= anchorDate
  );
  if (windowMeals.length < 3) return [];

  const medRows = db
    .prepare(`SELECT name, generic_name, strength, created_at FROM medications WHERE profile_id = ?`)
    .all(profileId) as Array<{
    name: string;
    generic_name: string;
    strength: string;
    created_at: string;
  }>;
  const profileRow = db
    .prepare(`SELECT allergies_json FROM profiles WHERE id = ?`)
    .get(profileId) as { allergies_json?: string } | undefined;
  const allergies = parseAllergiesJson(profileRow?.allergies_json);
  const existingMemories = listPatientMemories(db, profileId);
  const memoryByKey = new Map(existingMemories.map((m) => [m.memoryKey, m]));

  // Group meals by canonical ingredient key
  const byFoodKey = new Map<
    string,
    { label: string; meals: ConfirmedMeal[]; slots: Map<string, number> }
  >();

  for (const meal of windowMeals) {
    const seenKeysInMeal = new Set<string>();
    const rawItems =
      meal.confirmedIngredients.length > 0 ? meal.confirmedIngredients : [meal.mealLabel];
    for (const raw of rawItems) {
      const canon = canonicalizeFoodItem(raw);
      if (seenKeysInMeal.has(canon.canonicalKey)) continue;
      seenKeysInMeal.add(canon.canonicalKey);
      const entry = byFoodKey.get(canon.canonicalKey) ?? {
        label: canon.displayLabel,
        meals: [],
        slots: new Map<string, number>(),
      };
      entry.meals.push(meal);
      entry.slots.set(meal.mealSlot, (entry.slots.get(meal.mealSlot) ?? 0) + 1);
      byFoodKey.set(canon.canonicalKey, entry);
    }
  }

  const candidates: PatternCandidate[] = [];

  for (const [canonicalKey, group] of byFoodKey.entries()) {
    const distinctDates = Array.from(new Set(group.meals.map((m) => m.eatenDate))).sort();
    if (distinctDates.length < 3) continue;

    // Determine dominant meal slot
    let dominantSlot = 'breakfast';
    let bestCount = -1;
    for (const [slot, cnt] of group.slots.entries()) {
      if (cnt > bestCount) {
        bestCount = cnt;
        dominantSlot = slot;
      }
    }

    const memoryKey = `recurring_food:${canonicalKey}`;
    const existingMem = memoryByKey.get(memoryKey);

    // Never re-ask if already confirmed by patient or permanently dismissed (>= 2)
    if (existingMem && existingMem.status === 'confirmed') continue;
    if (existingMem && existingMem.dismissedCount >= 2) continue;

    // Check deterministic safety interaction with patient's active medicines
    const checkSample = runDeterministicSafetyCheckOnly({
      activeMedications: medRows.map((m) => ({
        name: m.name,
        genericName: m.generic_name,
        strength: m.strength,
      })),
      allergies,
      queryItems: [group.label],
    });
    const actionable = checkSample.findings.filter(
      (f) => f.outcome === 'avoid' || f.outcome === 'space_apart' || f.outcome === 'keep_steady'
    );
    const interactingMedNames = Array.from(new Set(actionable.map((f) => f.itemB)));
    const hasInteractingMedication = actionable.length > 0;

    // Cooldown & new-evidence enforcement after 1st dismissal
    let isNewEvidenceAfterDismissal = false;
    if (existingMem && existingMem.dismissedCount === 1) {
      if (existingMem.cooldownUntil && nowIso < existingMem.cooldownUntil) {
        continue;
      }
      const dismissedDate = (existingMem.dismissedAt ?? '').slice(0, 10);
      const postDismissDistinctDates = Array.from(
        new Set(
          group.meals
            .filter(
              (m) =>
                (existingMem.dismissedAt && m.confirmedAt > existingMem.dismissedAt) ||
                (dismissedDate && m.eatenDate > dismissedDate)
            )
            .map((m) => m.eatenDate)
        )
      );
      const hasNewInteractingMed =
        hasInteractingMedication &&
        Boolean(existingMem.dismissedAt) &&
        medRows.some(
          (m) =>
            m.created_at > existingMem.dismissedAt! &&
            interactingMedNames.some((n) => n.toLowerCase().includes(m.name.toLowerCase()))
        );
      if (postDismissDistinctDates.length < 3 && !hasNewInteractingMed) {
        continue;
      }
      isNewEvidenceAfterDismissal = true;
    }

    // Clock-time clustering (+/- 60 min around median)
    const timeCluster = computeClusteredTypicalTime(group.meals.map((m) => m.eatenTime));
    const supportingRecords: SupportingRecordRef[] = group.meals.map((m) => ({
      table: 'confirmed_meals',
      id: m.id,
      date: m.eatenDate,
    }));

    const summaryText = timeCluster?.typicalTime
      ? `Usually have ${group.label} at ${dominantSlot} around ${timeCluster.typicalTime}`
      : `Regularly have ${group.label} (${distinctDates.length} days recently)`;

    candidates.push({
      memoryKey,
      category: 'recurring_food',
      canonicalKey,
      itemLabel: group.label,
      mealSlot: dominantSlot,
      distinctDates,
      supportingRecords,
      typicalTime: timeCluster?.typicalTime ?? null,
      timeSpreadMinutes: timeCluster?.maxDeviation ?? null,
      summaryText,
      hasInteractingMedication,
      interactingMedNames,
      isNewEvidenceAfterDismissal,
    });
  }

  // Also detect recurring breakfast/lunch/dinner meal-time pattern across distinct days
  for (const slot of ['breakfast', 'lunch', 'dinner'] as const) {
    const slotMeals = windowMeals.filter((m) => m.mealSlot === slot);
    const distinctDates = Array.from(new Set(slotMeals.map((m) => m.eatenDate))).sort();
    if (distinctDates.length < 3) continue;

    const timeCluster = computeClusteredTypicalTime(slotMeals.map((m) => m.eatenTime));
    if (!timeCluster || !timeCluster.typicalTime) continue;

    const memoryKey = `routine:meal_time:${slot}`;
    const existingMem = memoryByKey.get(memoryKey);
    // Only propose a meal-time confirmation if the routine slot is NOT yet confirmed by patient
    if (existingMem && existingMem.status === 'confirmed' && existingMem.sourceType === 'patient_confirmed') {
      continue;
    }
    if (existingMem && existingMem.dismissedCount >= 2) continue;

    let isNewEvidenceAfterDismissal = false;
    if (existingMem && existingMem.dismissedCount === 1) {
      if (existingMem.cooldownUntil && nowIso < existingMem.cooldownUntil) continue;
      const postDates = Array.from(
        new Set(
          slotMeals
            .filter((m) => existingMem.dismissedAt && m.confirmedAt > existingMem.dismissedAt)
            .map((m) => m.eatenDate)
        )
      );
      if (postDates.length < 3) continue;
      isNewEvidenceAfterDismissal = true;
    }

    const slotLabel = slot.charAt(0).toUpperCase() + slot.slice(1);
    candidates.push({
      memoryKey,
      category: 'meal_time',
      canonicalKey: `slot_${slot}`,
      itemLabel: slotLabel,
      mealSlot: slot,
      distinctDates,
      supportingRecords: slotMeals.map((m) => ({
        table: 'confirmed_meals',
        id: m.id,
        date: m.eatenDate,
      })),
      typicalTime: timeCluster.typicalTime,
      timeSpreadMinutes: timeCluster.maxDeviation,
      summaryText: `${slotLabel} around ${timeCluster.typicalTime}`,
      hasInteractingMedication: slot === 'breakfast',
      interactingMedNames: [],
      isNewEvidenceAfterDismissal,
    });
  }

  return candidates;
}

/**
 * Executes a single bounded agent tool strictly scoped to `profileId`.
 * Rejects any unlisted or high-impact tool (such as sending pharmacist messages
 * or changing medication reminders) deterministically.
 */
export function executeAgentTool(
  db: Database.Database,
  profileId: string,
  toolName: string,
  rawArgs: Record<string, unknown>,
  options?: { nowIso?: string }
): {
  allowed: boolean;
  ok: boolean;
  data?: unknown;
  error?: string;
  followUpUpserted?: boolean;
  memoryUpserted?: boolean;
} {
  if (!ALLOWED_AGENT_TOOLS.has(toolName)) {
    return {
      allowed: false,
      ok: false,
      error: `PERMISSION_DENIED: Tool "${toolName}" is not permitted. Agents cannot send messages or modify prescriptions/reminders directly.`,
    };
  }

  const nowIso = options?.nowIso ?? new Date().toISOString();

  if (toolName === 'get_patient_snapshot') {
    const profile = db
      .prepare(
        `SELECT name, diagnoses_json, allergies_json, dietary_preferences_json,
                breakfast_time, lunch_time, dinner_time, bedtime, routine_saved_by_patient_at
         FROM profiles WHERE id = ?`
      )
      .get(profileId) as Record<string, unknown> | undefined;
    if (!profile) return { allowed: true, ok: false, error: 'Profile not found' };

    const meds = db
      .prepare(
        `SELECT id, name, generic_name, strength, scheduled_times_json, timing_notes
         FROM medications WHERE profile_id = ? LIMIT 12`
      )
      .all(profileId) as Array<Record<string, unknown>>;

    const notes = db
      .prepare(
        `SELECT note_date, title, summary FROM notes
         WHERE profile_id = ? ORDER BY note_date DESC LIMIT 3`
      )
      .all(profileId) as Array<Record<string, unknown>>;

    return {
      allowed: true,
      ok: true,
      data: {
        diagnoses: JSON.parse(String(profile.diagnoses_json ?? '[]')),
        allergies: parseAllergiesJson(profile.allergies_json).map((a) => ({
          substance: a.substance,
          severity: a.severity,
          provenance: a.provenance,
        })),
        medications: meds.map((m) => ({
          name: m.name,
          genericName: m.generic_name,
          strength: m.strength,
          scheduledTimes: JSON.parse(String(m.scheduled_times_json ?? '[]')),
          timingNotes: String(m.timing_notes ?? '').slice(0, 120),
        })),
        routineConfirmedByPatient: Boolean(profile.routine_saved_by_patient_at),
        recentPharmacistNotes: notes.map((n) => ({
          date: n.note_date,
          title: n.title,
          summary: String(n.summary ?? '').slice(0, 180),
        })),
      },
    };
  }

  if (toolName === 'get_recent_confirmed_meals') {
    const meals = listConfirmedMeals(db, profileId, 14).map((m) => ({
      id: m.id,
      mealLabel: m.mealLabel,
      mealSlot: m.mealSlot,
      eatenDate: m.eatenDate,
      eatenTime: m.eatenTime,
      ingredients: m.confirmedIngredients.slice(0, 6),
    }));
    return { allowed: true, ok: true, data: { confirmedMeals: meals } };
  }

  if (toolName === 'get_recent_dose_and_diary') {
    const doses = db
      .prepare(
        `SELECT medication_id, scheduled_date, scheduled_time, status, taken_at, reason
         FROM dose_logs WHERE profile_id = ? ORDER BY scheduled_date DESC LIMIT 12`
      )
      .all(profileId);
    const symptoms = db
      .prepare(
        `SELECT id, log_date, description, severity, ongoing
         FROM symptoms WHERE profile_id = ? ORDER BY log_date DESC LIMIT 5`
      )
      .all(profileId);
    const diaryNotes = db
      .prepare(
        `SELECT id, log_date, content FROM diary_notes
         WHERE profile_id = ? ORDER BY log_date DESC LIMIT 5`
      )
      .all(profileId);
    return {
      allowed: true,
      ok: true,
      data: {
        recordedDoses: doses,
        recentSymptoms: symptoms,
        recentDiaryNotes: diaryNotes,
        note: 'Missing dose logs are not recorded; never treat unlogged slots as missed doses.',
      },
    };
  }

  if (toolName === 'check_interactions_deterministic') {
    const items = Array.isArray(rawArgs.items)
      ? rawArgs.items.map((x) => String(x).trim()).filter(Boolean).slice(0, 8)
      : [];
    const meds = db
      .prepare(`SELECT name, generic_name, strength FROM medications WHERE profile_id = ?`)
      .all(profileId) as Array<{ name: string; generic_name: string; strength: string }>;
    const profileRow = db
      .prepare(`SELECT allergies_json FROM profiles WHERE id = ?`)
      .get(profileId) as { allergies_json?: string } | undefined;
    const result = runDeterministicSafetyCheckOnly({
      activeMedications: meds.map((m) => ({
        name: m.name,
        genericName: m.generic_name,
        strength: m.strength,
      })),
      allergies: parseAllergiesJson(profileRow?.allergies_json),
      queryItems: items,
    });
    return {
      allowed: true,
      ok: true,
      data: {
        overallOutcome: result.overallOutcome,
        actionableFindings: result.findings.map((f) => ({
          itemA: f.itemA,
          itemB: f.itemB,
          outcome: f.outcome,
          headline: f.headline,
          whenToTakeIt: f.whenToTakeIt,
        })),
      },
    };
  }

  if (toolName === 'get_existing_memories_and_followups') {
    const memories = listPatientMemories(db, profileId).map((m) => ({
      id: m.id,
      memoryKey: m.memoryKey,
      summaryText: m.summaryText,
      sourceType: m.sourceType,
      status: m.status,
      dismissedCount: m.dismissedCount,
    }));
    const pendingFollowUps = listAgentFollowUps(db, profileId, true).map((f) => ({
      id: f.id,
      surface: f.surface,
      followUpType: f.followUpType,
      dedupeKey: f.dedupeKey,
      title: f.title,
    }));
    return { allowed: true, ok: true, data: { memories, pendingFollowUps } };
  }

  if (toolName === 'propose_inferred_memory') {
    const memoryKey = String(rawArgs.memoryKey ?? '').trim();
    const category = (['meal_time', 'recurring_food', 'medication_timing', 'preference', 'observation'].includes(
      String(rawArgs.category)
    )
      ? String(rawArgs.category)
      : 'observation') as MemoryCategory;
    const summaryText = scrubAgentText(
      String(rawArgs.summaryText ?? ''),
      'Observed routine pattern'
    );
    if (!memoryKey) {
      return { allowed: true, ok: false, error: 'memoryKey is required' };
    }
    const supportingRecords: SupportingRecordRef[] = Array.isArray(rawArgs.supportingRecords)
      ? (rawArgs.supportingRecords as Array<Record<string, unknown>>)
          .filter((r) => r && r.table && r.id)
          .map((r) => ({
            table: String(r.table),
            id: String(r.id),
            date: String(r.date ?? ''),
          }))
      : [];
    const relevantDates = Array.isArray(rawArgs.relevantDates)
      ? rawArgs.relevantDates.map((d) => String(d)).filter(Boolean)
      : [];
    const structuredValue =
      rawArgs.structuredValue && typeof rawArgs.structuredValue === 'object'
        ? (rawArgs.structuredValue as Record<string, unknown>)
        : {};

    const { memory, skippedProtected } = upsertInferredMemory(db, profileId, {
      category,
      memoryKey,
      summaryText,
      structuredValue,
      supportingRecords,
      relevantDates,
      confidenceCount: Math.max(1, Number(rawArgs.confidenceCount ?? relevantDates.length ?? 1)),
    });
    return {
      allowed: true,
      ok: true,
      memoryUpserted: !skippedProtected,
      data: { memoryId: memory.id, skippedProtected, status: memory.status },
    };
  }

  if (toolName === 'propose_follow_up') {
    const surface = (['home', 'interaction_check', 'diary'].includes(String(rawArgs.surface))
      ? String(rawArgs.surface)
      : 'home') as AgentFollowUpSurface;
    const followUpType = (['habit_confirm', 'timing_tip', 'missing_info', 'reminder_suggestion'].includes(
      String(rawArgs.followUpType)
    )
      ? String(rawArgs.followUpType)
      : 'timing_tip') as AgentFollowUpType;
    const dedupeKey = String(rawArgs.dedupeKey ?? '').trim();
    if (!dedupeKey) return { allowed: true, ok: false, error: 'dedupeKey is required' };

    const title = scrubAgentText(String(rawArgs.title ?? ''), 'Quick check-in');
    const body = scrubAgentText(
      String(rawArgs.body ?? ''),
      'Review this note when convenient and confirm if it matches your routine.'
    );

    const res = upsertPendingFollowUp(db, profileId, {
      surface,
      followUpType,
      title,
      body,
      memoryId: typeof rawArgs.memoryId === 'string' ? rawArgs.memoryId : null,
      dedupeKey,
      payload:
        rawArgs.payload && typeof rawArgs.payload === 'object'
          ? (rawArgs.payload as Record<string, unknown>)
          : {},
      allowAfterCooldownWithNewEvidence: Boolean(rawArgs.allowAfterCooldownWithNewEvidence),
      nowIso,
    });
    return {
      allowed: true,
      ok: true,
      followUpUpserted: Boolean(res.followUp),
      data: {
        followUpId: res.followUp?.id ?? null,
        created: res.created,
        suppressedReason: res.suppressedReason ?? null,
      },
    };
  }

  if (toolName === 'propose_pharmacist_draft') {
    const dedupeKey = String(rawArgs.dedupeKey ?? '').trim();
    if (!dedupeKey) return { allowed: true, ok: false, error: 'dedupeKey is required' };

    const subject = scrubAgentText(
      String(rawArgs.subject ?? 'Question for your pharmacist'),
      'Question for your pharmacist'
    );
    const draftBody = scrubAgentText(
      String(rawArgs.draftBody ?? ''),
      'I would like to check on how my recent routine or symptom changes fit with my current medicines.'
    );
    const reason = scrubAgentText(
      String(rawArgs.reason ?? ''),
      'Prepared as an unsent draft for your review.'
    );

    // Propose-only: writes an unsent draft to agent_follow_ups (surface='pharmacy_draft'),
    // NEVER inserts into pharmacist_messages!
    const res = upsertPendingFollowUp(db, profileId, {
      surface: 'pharmacy_draft',
      followUpType: 'pharmacist_draft',
      title: subject,
      body: reason,
      dedupeKey,
      payload: {
        draftSubject: subject,
        draftBody,
        unsent: true,
      },
      allowAfterCooldownWithNewEvidence: Boolean(rawArgs.allowAfterCooldownWithNewEvidence),
      nowIso,
    });
    return {
      allowed: true,
      ok: true,
      followUpUpserted: Boolean(res.followUp),
      data: {
        draftId: res.followUp?.id ?? null,
        sent: false,
        note: 'Saved as unsent draft requiring explicit patient confirmation to send.',
      },
    };
  }

  return { allowed: false, ok: false, error: 'Unknown tool' };
}

const AGENT_TOOL_DECLARATIONS = [
  {
    type: 'function',
    name: 'get_patient_snapshot',
    description: 'Read compact patient medicines, allergies, diagnoses, and recent pharmacist notes.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'get_recent_confirmed_meals',
    description: 'Read recent patient-confirmed meals (actual consumption only, not searches).',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'get_recent_dose_and_diary',
    description: 'Read recent recorded dose logs, symptoms, and diary notes.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'check_interactions_deterministic',
    description: 'Run deterministic FDA safety & allergy checks for candidate items against active medicines.',
    parameters: {
      type: 'object',
      properties: {
        items: { type: 'array', items: { type: 'string' } },
      },
      required: ['items'],
    },
  },
  {
    type: 'function',
    name: 'get_existing_memories_and_followups',
    description: 'Read existing memories and pending follow-ups to avoid duplicates.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'propose_inferred_memory',
    description: 'Propose an unconfirmed inferred routine pattern with supporting records.',
    parameters: {
      type: 'object',
      properties: {
        memoryKey: { type: 'string' },
        category: { type: 'string' },
        summaryText: { type: 'string' },
        structuredValue: { type: 'object' },
        supportingRecords: { type: 'array', items: { type: 'object' } },
        relevantDates: { type: 'array', items: { type: 'string' } },
        confidenceCount: { type: 'number' },
      },
      required: ['memoryKey', 'category', 'summaryText'],
    },
  },
  {
    type: 'function',
    name: 'propose_follow_up',
    description: 'Propose a short, optional patient follow-up card (never auto-modifies schedule).',
    parameters: {
      type: 'object',
      properties: {
        surface: { type: 'string', enum: ['home', 'interaction_check', 'diary'] },
        followUpType: {
          type: 'string',
          enum: ['habit_confirm', 'timing_tip', 'missing_info', 'reminder_suggestion'],
        },
        title: { type: 'string' },
        body: { type: 'string' },
        memoryId: { type: 'string' },
        dedupeKey: { type: 'string' },
      },
      required: ['surface', 'followUpType', 'title', 'body', 'dedupeKey'],
    },
  },
  {
    type: 'function',
    name: 'propose_pharmacist_draft',
    description:
      'Prepare an UNSENT draft question for the pharmacist. Patient must review and click Send.',
    parameters: {
      type: 'object',
      properties: {
        subject: { type: 'string' },
        draftBody: { type: 'string' },
        reason: { type: 'string' },
        dedupeKey: { type: 'string' },
      },
      required: ['subject', 'draftBody', 'dedupeKey'],
    },
  },
];

/**
 * Deterministic fallback/demo coordination for meaningful events when Gemini is not needed
 * or Demo Mode is active or the model fails transiently.
 */
function runDeterministicEventCoordination(
  db: Database.Database,
  event: AgentEventRow,
  nowIso: string
): {
  toolLogs: AgentToolCallLog[];
  memoriesUpserted: number;
  followUpsUpserted: number;
  needsGeminiInterpretation: boolean;
  summaryContext: string;
} {
  const toolLogs: AgentToolCallLog[] = [];
  let memoriesUpserted = 0;
  let followUpsUpserted = 0;
  let needsGeminiInterpretation = false;
  let summaryContext = '';

  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(event.payload_json || '{}');
  } catch {
    payload = {};
  }

  if (event.event_type === 'meal_confirmed') {
    const anchorDate =
      typeof payload.eatenDate === 'string' ? payload.eatenDate : undefined;
    const candidates = detectRecurringMealPatterns(db, event.profile_id, {
      anchorDate,
      nowIso,
    });

    for (const cand of candidates.slice(0, 2)) {
      const memRes = executeAgentTool(
        db,
        event.profile_id,
        'propose_inferred_memory',
        {
          memoryKey: cand.memoryKey,
          category: cand.category,
          summaryText: cand.summaryText,
          structuredValue: {
            canonicalKey: cand.canonicalKey,
            itemLabel: cand.itemLabel,
            slot: cand.mealSlot,
            typicalTime: cand.typicalTime,
            time: cand.typicalTime,
            label: cand.itemLabel,
          },
          supportingRecords: cand.supportingRecords,
          relevantDates: cand.distinctDates,
          confidenceCount: cand.distinctDates.length,
        },
        { nowIso }
      );
      toolLogs.push({
        round: 0,
        toolName: 'propose_inferred_memory',
        allowed: memRes.allowed,
        ok: memRes.ok,
      });
      if (memRes.memoryUpserted) memoriesUpserted += 1;

      const memoryId =
        memRes.data && typeof (memRes.data as { memoryId?: string }).memoryId === 'string'
          ? (memRes.data as { memoryId: string }).memoryId
          : null;

      if (memRes.ok && !(memRes.data as { skippedProtected?: boolean })?.skippedProtected) {
        const questionTitle =
          cand.category === 'meal_time' && cand.typicalTime
            ? `Is ${cand.typicalTime} your usual ${cand.mealSlot} time?`
            : cand.typicalTime
            ? `Do you usually have ${cand.itemLabel} around ${cand.typicalTime}?`
            : `Is ${cand.itemLabel} a regular part of your routine?`;

        const medNote =
          cand.hasInteractingMedication && cand.interactingMedNames.length > 0
            ? ` Knowing this helps tailor spacing tips with ${cand.interactingMedNames.join(', ')}.`
            : '';

        const questionBody =
          cand.category === 'meal_time' && cand.typicalTime
            ? `You’ve logged ${cand.mealSlot} around ${cand.typicalTime} on ${cand.distinctDates.length} separate days recently. Is that your usual time?${medNote}`
            : `You’ve confirmed ${cand.itemLabel} on ${cand.distinctDates.length} separate days in the past 2 weeks${
                cand.typicalTime ? ` (usually around ${cand.typicalTime})` : ''
              }. Should MedClarity remember this habit?${medNote}`;

        const fupRes = executeAgentTool(
          db,
          event.profile_id,
          'propose_follow_up',
          {
            surface: 'home',
            followUpType: 'habit_confirm',
            title: questionTitle,
            body: questionBody,
            memoryId,
            dedupeKey: `habit_confirm:${cand.memoryKey}`,
            payload: {
              memoryKey: cand.memoryKey,
              suggestedTime: cand.typicalTime,
              distinctDays: cand.distinctDates.length,
              supportingDates: cand.distinctDates,
            },
            allowAfterCooldownWithNewEvidence: cand.isNewEvidenceAfterDismissal,
          },
          { nowIso }
        );
        toolLogs.push({
          round: 0,
          toolName: 'propose_follow_up',
          allowed: fupRes.allowed,
          ok: fupRes.ok,
        });
        if (fupRes.followUpUpserted) followUpsUpserted += 1;

        if (cand.hasInteractingMedication) {
          needsGeminiInterpretation = true;
          summaryContext = `Confirmed meal pattern (${cand.summaryText}) overlaps with interacting medicines: ${cand.interactingMedNames.join(', ')}.`;
        }
      }
    }
  } else if (event.event_type === 'symptom_added' || event.event_type === 'diary_added') {
    const desc = String(payload.description ?? payload.content ?? '').trim();
    const severity = String(payload.severity ?? '');
    const triggersFollowUp =
      severity === 'Severe' ||
      severity === 'Moderate' ||
      /bruis|bleed|dizz|muscle pain|rash|swelling|nausea|fatigue/i.test(desc);

    if (triggersFollowUp) {
      needsGeminiInterpretation = true;
      summaryContext = `Patient logged ${event.event_type === 'symptom_added' ? 'symptom' : 'diary note'}: "${desc.slice(
        0,
        180
      )}" (severity: ${severity || 'unspecified'}).`;

      // Deterministic draft safety net if in demo mode or Gemini fails
      const draftRes = executeAgentTool(
        db,
        event.profile_id,
        'propose_pharmacist_draft',
        {
          subject: 'Question about a recent symptom',
          draftBody: `Hello, I logged "${desc.slice(
            0,
            160
          )}" in my health diary. Could this be related to any of my current medicines, and is there anything I should adjust or watch for?`,
          reason:
            'Prepared an unsent question for your pharmacist based on your recent diary entry. Review or edit before sending.',
          dedupeKey: `pharmacist_draft:${event.source_record_id}`,
        },
        { nowIso }
      );
      toolLogs.push({
        round: 0,
        toolName: 'propose_pharmacist_draft',
        allowed: draftRes.allowed,
        ok: draftRes.ok,
      });
      if (draftRes.followUpUpserted) followUpsUpserted += 1;
    }
  } else if (event.event_type === 'medication_changed' || event.event_type === 'allergy_changed') {
    const action = String(payload.action ?? '');
    if (action === 'added' || action === 'updated') {
      needsGeminiInterpretation = true;
      summaryContext = `Patient ${event.event_type} (${action}): ${String(
        payload.name ?? payload.substance ?? ''
      )}. Check overlap with confirmed habits or existing medicines.`;

      // Check existing confirmed habits against newly added medicine deterministically
      const confirmedHabits = listPatientMemories(db, event.profile_id).filter(
        (m) => m.status === 'confirmed' && m.category === 'recurring_food'
      );
      const habitLabels = confirmedHabits
        .map((m) => String(m.structuredValue.itemLabel ?? m.summaryText))
        .filter(Boolean);

      if (habitLabels.length > 0) {
        const check = executeAgentTool(
          db,
          event.profile_id,
          'check_interactions_deterministic',
          { items: habitLabels },
          { nowIso }
        );
        toolLogs.push({
          round: 0,
          toolName: 'check_interactions_deterministic',
          allowed: check.allowed,
          ok: check.ok,
        });
        const findings =
          (check.data as { actionableFindings?: Array<{ headline: string; whenToTakeIt: string; itemB: string }> })
            ?.actionableFindings ?? [];
        if (findings.length > 0) {
          const top = findings[0];
          const fup = executeAgentTool(
            db,
            event.profile_id,
            'propose_follow_up',
            {
              surface: 'home',
              followUpType: 'timing_tip',
              title: top.headline,
              body: `Because your medicine list changed, note that your confirmed routine overlaps with ${top.itemB}. ${top.whenToTakeIt}`,
              dedupeKey: `med_habit_overlap:${event.source_record_id}:${top.itemB.toLowerCase()}`,
            },
            { nowIso }
          );
          toolLogs.push({
            round: 0,
            toolName: 'propose_follow_up',
            allowed: fup.allowed,
            ok: fup.ok,
          });
          if (fup.followUpUpserted) followUpsUpserted += 1;
        }
      }
    }
  } else if (event.event_type === 'dose_recorded') {
    // Only consider explicit 'missed' or 'taken_late' with recurring pattern (NEVER missing logs!)
    const status = String(payload.status ?? '');
    if (status === 'missed' || status === 'taken_late') {
      const recentLateOrMissed = db
        .prepare(
          `SELECT COUNT(DISTINCT scheduled_date) AS cnt FROM dose_logs
           WHERE profile_id = ? AND medication_id = ? AND status IN ('missed', 'taken_late')
           ORDER BY scheduled_date DESC LIMIT 14`
        )
        .get(event.profile_id, String(payload.medicationId ?? '')) as { cnt: number };

      if ((recentLateOrMissed?.cnt ?? 0) >= 3) {
        const med = db
          .prepare(`SELECT name FROM medications WHERE id = ? AND profile_id = ?`)
          .get(String(payload.medicationId ?? ''), event.profile_id) as
          | { name: string }
          | undefined;
        if (med) {
          const fup = executeAgentTool(
            db,
            event.profile_id,
            'propose_follow_up',
            {
              surface: 'home',
              followUpType: 'reminder_suggestion',
              title: `Want to review your ${med.name} schedule?`,
              body: `You’ve recorded ${med.name} as missed or taken late on ${recentLateOrMissed.cnt} days. You can adjust your reminder time in Daily Schedule if another time works better.`,
              dedupeKey: `dose_timing_tip:${String(payload.medicationId ?? '')}`,
            },
            { nowIso }
          );
          toolLogs.push({
            round: 0,
            toolName: 'propose_follow_up',
            allowed: fup.allowed,
            ok: fup.ok,
          });
          if (fup.followUpUpserted) followUpsUpserted += 1;
        }
      }
    }
  }

  return {
    toolLogs,
    memoriesUpserted,
    followUpsUpserted,
    needsGeminiInterpretation,
    summaryContext,
  };
}

/**
 * Runs a bounded multi-turn Gemini `ai.interactions.create` tool-calling workflow
 * for meaningful events where interpretation adds value.
 */
async function runBoundedGeminiAgentLoop(params: {
  db: Database.Database;
  profileId: string;
  event: AgentEventRow;
  summaryContext: string;
  nowIso: string;
  interactionsRunner?: InteractionsRunnerFn;
}): Promise<{
  toolLogs: AgentToolCallLog[];
  memoriesUpserted: number;
  followUpsUpserted: number;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedTokens: number;
  toolRounds: number;
  errored: boolean;
  errorCode?: string;
}> {
  const cfg = getAgentConfig();
  const toolLogs: AgentToolCallLog[] = [];
  let memoriesUpserted = 0;
  let followUpsUpserted = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let thoughtTokens = 0;
  let cachedTokens = 0;
  let toolRounds = 0;

  const runner: InteractionsRunnerFn =
    params.interactionsRunner ??
    (async (payload) => {
      const ai = getGeminiClient();
      const interactionsApi = (
        ai as unknown as {
          interactions: {
            create: (req: Record<string, unknown>) => Promise<InteractionsResponseLike>;
          };
        }
      ).interactions;
      return interactionsApi.create(payload);
    });

  const systemInstruction = `You are MedClarity's bounded care-coordination agent.
RULES:
1. Only read data for the current patient via the provided compact read tools.
2. Never diagnose, prescribe, or advise stopping/changing medication doses.
3. Never treat missing logs as missed doses or meals.
4. Only use propose_follow_up, propose_inferred_memory, or propose_pharmacist_draft when genuinely helpful and non-duplicative.
5. Keep any proposed follow-up short, calm, plain language (under 2 sentences).
6. Stop calling tools once you have proposed what is needed or decided no extra action is needed.`;

  const initialPrompt = `Event: ${params.event.event_type} (record ${params.event.source_record_id})
Context: ${params.summaryContext.slice(0, 600)}
Decide if a compact read + optional non-duplicative follow-up or unsent pharmacist draft adds value. If existing follow-ups already cover it, respond briefly with "No additional action needed."`;

  // Stateless history array (store: false)
  const conversation: Array<Record<string, unknown>> = [
    { role: 'user', content: initialPrompt.slice(0, cfg.maxInputChars) },
  ];

  try {
    for (let round = 1; round <= cfg.maxToolRounds; round++) {
      toolRounds = round;
      const response = await runner({
        model: GEMINI_MODEL,
        store: false,
        system_instruction: systemInstruction,
        tools: AGENT_TOOL_DECLARATIONS,
        generation_config: {
          max_output_tokens: cfg.coordinatorMaxOutputTokens,
          thinking_level: cfg.thinkingLevel,
        },
        input: conversation,
      });

      if (response.usage) {
        inputTokens += response.usage.total_input_tokens ?? 0;
        outputTokens += response.usage.total_output_tokens ?? 0;
        thoughtTokens += response.usage.total_thought_tokens ?? 0;
        cachedTokens += response.usage.total_cached_tokens ?? 0;
      }

      const steps = Array.isArray(response.steps) ? response.steps : [];
      const fnCalls = steps.filter((s) => s.type === 'function_call' && s.name);

      if (fnCalls.length === 0) {
        break;
      }

      // Append model turn with function_calls and execute each safely
      conversation.push({
        role: 'model',
        content: fnCalls.map((fc) => ({
          type: 'function_call',
          id: fc.id || `call_${round}_${fc.name}`,
          name: fc.name,
          arguments: fc.arguments ?? {},
        })),
      });

      const resultParts: Array<Record<string, unknown>> = [];
      for (const fc of fnCalls) {
        const toolName = String(fc.name);
        const exec = executeAgentTool(
          params.db,
          params.profileId,
          toolName,
          (fc.arguments ?? {}) as Record<string, unknown>,
          { nowIso: params.nowIso }
        );
        toolLogs.push({
          round,
          toolName,
          allowed: exec.allowed,
          ok: exec.ok,
          error: exec.error,
        });
        if (exec.memoryUpserted) memoriesUpserted += 1;
        if (exec.followUpUpserted) followUpsUpserted += 1;

        resultParts.push({
          type: 'function_result',
          call_id: fc.id || `call_${round}_${toolName}`,
          name: toolName,
          result: JSON.stringify(
            exec.ok ? exec.data ?? { ok: true } : { error: exec.error }
          ).slice(0, 2000),
        });
      }

      conversation.push({ role: 'user', content: resultParts });
    }

    return {
      toolLogs,
      memoriesUpserted,
      followUpsUpserted,
      inputTokens,
      outputTokens,
      thoughtTokens,
      cachedTokens,
      toolRounds,
      errored: false,
    };
  } catch (err) {
    const code = err instanceof Error ? err.name : 'GEMINI_ERROR';
    return {
      toolLogs,
      memoriesUpserted,
      followUpsUpserted,
      inputTokens,
      outputTokens,
      thoughtTokens,
      cachedTokens,
      toolRounds,
      errored: true,
      errorCode: code,
    };
  }
}

/**
 * Processes a single queued agent event with durable leasing, duplicate-fingerprint
 * suppression, bounded retries, deterministic rules, and optional bounded Gemini coordination.
 */
export async function processSingleAgentEvent(
  db: Database.Database,
  eventId: string,
  options?: ProcessAgentOptions
): Promise<{
  eventId: string;
  status: string;
  memoriesUpserted: number;
  followUpsUpserted: number;
}> {
  const cfg = getAgentConfig();
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const leaseToken = `lease_${crypto.randomUUID().slice(0, 12)}`;
  const leaseMs = Math.max(60_000, cfg.runTimeoutMs * 2);
  const leaseExpiresAt = new Date(Date.parse(nowIso) + leaseMs).toISOString();

  // Atomically claim event lease
  let claimedEvent: AgentEventRow | null = null;
  let duplicateOfCompleted = false;

  const claimTx = db.transaction(() => {
    const evt = db
      .prepare(`SELECT * FROM agent_events WHERE id = ?`)
      .get(eventId) as AgentEventRow | undefined;
    if (!evt) return;
    if (evt.status !== 'pending') return;
    if (evt.next_retry_at && evt.next_retry_at > nowIso) return;

    // Duplicate-fingerprint check against already completed events for same profile
    const priorCompleted = db
      .prepare(
        `SELECT id FROM agent_events
         WHERE profile_id = ? AND event_fingerprint = ? AND status = 'completed' AND id != ?
         LIMIT 1`
      )
      .get(evt.profile_id, evt.event_fingerprint, evt.id);

    if (priorCompleted) {
      db.prepare(
        `UPDATE agent_events SET status = 'skipped_duplicate', updated_at = ? WHERE id = ?`
      ).run(nowIso, evt.id);
      duplicateOfCompleted = true;
      return;
    }

    db.prepare(
      `UPDATE agent_events
       SET status = 'processing', attempt_count = attempt_count + 1,
           lease_token = ?, lease_expires_at = ?, updated_at = ?
       WHERE id = ? AND status = 'pending'`
    ).run(leaseToken, leaseExpiresAt, nowIso, evt.id);

    claimedEvent = db
      .prepare(`SELECT * FROM agent_events WHERE id = ?`)
      .get(evt.id) as AgentEventRow;
  });

  claimTx();

  if (duplicateOfCompleted) {
    return { eventId, status: 'skipped_duplicate', memoriesUpserted: 0, followUpsUpserted: 0 };
  }
  if (!claimedEvent) {
    return { eventId, status: 'not_claimed', memoriesUpserted: 0, followUpsUpserted: 0 };
  }

  const evt = claimedEvent as AgentEventRow;
  const runId = `run_${crypto.randomUUID().slice(0, 12)}`;
  const startedMs = Date.now();

  db.prepare(
    `INSERT INTO agent_runs (
      id, event_id, profile_id, attempt_number, status, started_at
    ) VALUES (?, ?, ?, ?, 'running', ?)`
  ).run(runId, evt.id, evt.profile_id, evt.attempt_count, nowIso);

  const det = runDeterministicEventCoordination(db, evt, nowIso);
  const allToolLogs: AgentToolCallLog[] = [...det.toolLogs];
  let totalMemories = det.memoriesUpserted;
  let totalFollowUps = det.followUpsUpserted;
  let inputTokens = 0;
  let outputTokens = 0;
  let thoughtTokens = 0;
  let cachedTokens = 0;
  let toolRounds = 0;
  let executionMode: LlmExecutionType = 'deterministic_only';

  const activeMode = options?.forceMode ?? getAiExecutionMode();
  let finalError: string | null = null;

  if (det.needsGeminiInterpretation && (activeMode === 'live' || options?.interactionsRunner)) {
    const loopRes = await runBoundedGeminiAgentLoop({
      db,
      profileId: evt.profile_id,
      event: evt,
      summaryContext: det.summaryContext,
      nowIso,
      interactionsRunner: options?.interactionsRunner,
    });
    allToolLogs.push(...loopRes.toolLogs);
    totalMemories += loopRes.memoriesUpserted;
    totalFollowUps += loopRes.followUpsUpserted;
    inputTokens = loopRes.inputTokens;
    outputTokens = loopRes.outputTokens;
    thoughtTokens = loopRes.thoughtTokens;
    cachedTokens = loopRes.cachedTokens;
    toolRounds = loopRes.toolRounds;
    executionMode = loopRes.errored ? 'deterministic_only' : 'live';
    if (loopRes.errored) {
      finalError = loopRes.errorCode ?? 'GEMINI_ERROR';
    }
  } else if (activeMode === 'demo' && det.needsGeminiInterpretation) {
    executionMode = 'demo_fixture';
  }

  const finishIso = new Date().toISOString();
  const costUsd =
    executionMode === 'live'
      ? estimateCostUsd({ inputTokens, outputTokens, thoughtTokens, cachedTokens })
      : 0;

  // If Gemini errored AND we produced zero deterministic outputs AND retries remain, schedule 1 retry;
  // otherwise complete cleanly with deterministic outputs so user never loses safety/pattern updates.
  const shouldRetry =
    Boolean(finalError) &&
    totalMemories === 0 &&
    totalFollowUps === 0 &&
    evt.attempt_count < evt.max_attempts;

  const finalizeTx = db.transaction(() => {
    if (shouldRetry) {
      const retryAt = new Date(Date.parse(finishIso) + 2_000).toISOString();
      db.prepare(
        `UPDATE agent_runs
         SET status = 'failed', tool_calls_json = ?, follow_ups_upserted = ?, memories_upserted = ?,
             input_tokens = ?, output_tokens = ?, thought_tokens = ?, estimated_cost_usd = ?,
             error_code = ?, finished_at = ?
         WHERE id = ?`
      ).run(
        JSON.stringify(allToolLogs),
        totalFollowUps,
        totalMemories,
        inputTokens,
        outputTokens,
        thoughtTokens,
        costUsd,
        finalError,
        finishIso,
        runId
      );
      db.prepare(
        `UPDATE agent_events
         SET status = 'pending', lease_token = NULL, lease_expires_at = NULL,
             next_retry_at = ?, last_error = ?, updated_at = ?
         WHERE id = ?`
      ).run(retryAt, finalError, finishIso, evt.id);
    } else {
      const eventFinalStatus =
        finalError && totalMemories === 0 && totalFollowUps === 0
          ? 'failed_permanent'
          : 'completed';
      db.prepare(
        `UPDATE agent_runs
         SET status = ?, tool_calls_json = ?, follow_ups_upserted = ?, memories_upserted = ?,
             input_tokens = ?, output_tokens = ?, thought_tokens = ?, estimated_cost_usd = ?,
             error_code = ?, finished_at = ?
         WHERE id = ?`
      ).run(
        eventFinalStatus === 'completed' ? 'succeeded' : 'failed',
        JSON.stringify(allToolLogs),
        totalFollowUps,
        totalMemories,
        inputTokens,
        outputTokens,
        thoughtTokens,
        costUsd,
        finalError,
        finishIso,
        runId
      );
      db.prepare(
        `UPDATE agent_events
         SET status = ?, lease_token = NULL, lease_expires_at = NULL,
             last_error = ?, updated_at = ?
         WHERE id = ?`
      ).run(eventFinalStatus, finalError, finishIso, evt.id);
    }

    logLlmUsage(db, {
      workflowName: `agent:${evt.event_type}`,
      profileId: evt.profile_id,
      runId,
      model: GEMINI_MODEL,
      executionMode,
      inputTokens,
      outputTokens,
      thoughtTokens,
      cachedTokens,
      toolRounds,
      latencyMs: Date.now() - startedMs,
    });
  });

  finalizeTx();

  return {
    eventId: evt.id,
    status: shouldRetry ? 'retry_scheduled' : finalError && totalMemories === 0 && totalFollowUps === 0 ? 'failed_permanent' : 'completed',
    memoriesUpserted: totalMemories,
    followUpsUpserted: totalFollowUps,
  };
}

/**
 * Processes pending agent events for a profile (or all profiles).
 */
export async function processPendingAgentEvents(
  db: Database.Database,
  profileId?: string,
  options?: ProcessAgentOptions
): Promise<Array<{ eventId: string; status: string; memoriesUpserted: number; followUpsUpserted: number }>> {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const rows = profileId
    ? (db
        .prepare(
          `SELECT id FROM agent_events
           WHERE profile_id = ? AND status = 'pending' AND (next_retry_at IS NULL OR next_retry_at <= ?)
           ORDER BY created_at ASC LIMIT 10`
        )
        .all(profileId, nowIso) as Array<{ id: string }>)
    : (db
        .prepare(
          `SELECT id FROM agent_events
           WHERE status = 'pending' AND (next_retry_at IS NULL OR next_retry_at <= ?)
           ORDER BY created_at ASC LIMIT 20`
        )
        .all(nowIso) as Array<{ id: string }>);

  const results = [];
  for (const r of rows) {
    const res = await processSingleAgentEvent(db, r.id, options);
    results.push(res);
  }
  return results;
}
