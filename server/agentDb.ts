import Database from 'better-sqlite3';
import crypto from 'crypto';
import type {
  AgentFollowUp,
  AgentFollowUpStatus,
  AgentFollowUpSurface,
  AgentFollowUpType,
  AllergyProvenance,
  AllergySeverity,
  AvailableGroceryItem,
  ConfirmedMeal,
  GroceryAvailabilityStatus,
  GroceryReceipt,
  GroceryReceiptItem,
  InteractionAnalysisResult,
  LlmExecutionType,
  LlmUsageSummaryRow,
  MealSlot,
  MemoryCategory,
  MemoryConfirmationMode,
  MemoryProvenance,
  MemoryStatus,
  PatientAllergy,
  PatientMemory,
  SupportingRecordRef,
} from '../shared/types.ts';
import { estimateCostUsd, getAgentConfig } from './agentConfig.ts';
import {
  addDaysToIso,
  canonicalizeFoodItem,
  inferMealSlotFromTime,
  subtractDaysFromLocalDate,
} from './foodCanonical.ts';
import { JANE_DOE_PROFILE, SYNTHETIC_TEMPLATES } from './templates.ts';

export class AgentValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'AgentValidationError';
    this.statusCode = statusCode;
  }
}

export interface AgentEventRow {
  id: string;
  profile_id: string;
  event_type: string;
  source_table: string;
  source_record_id: string;
  event_fingerprint: string;
  payload_json: string;
  status: 'pending' | 'processing' | 'completed' | 'skipped_duplicate' | 'failed_permanent';
  attempt_count: number;
  max_attempts: number;
  lease_token: string | null;
  lease_expires_at: string | null;
  next_retry_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export function initAgentTables(db: Database.Database): void {
  const profileCols = new Set(
    (db.prepare(`PRAGMA table_info(profiles)`).all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!profileCols.has('allergies_json')) {
    db.exec(`ALTER TABLE profiles ADD COLUMN allergies_json TEXT NOT NULL DEFAULT '[]'`);
  }
  if (!profileCols.has('dietary_preferences_json')) {
    db.exec(`ALTER TABLE profiles ADD COLUMN dietary_preferences_json TEXT NOT NULL DEFAULT '[]'`);
  }
  if (!profileCols.has('routine_saved_by_patient_at')) {
    db.exec(`ALTER TABLE profiles ADD COLUMN routine_saved_by_patient_at TEXT`);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS confirmed_meals (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      source_check_id TEXT,
      source_recipe_id TEXT,
      meal_label TEXT NOT NULL,
      confirmed_ingredients_json TEXT NOT NULL DEFAULT '[]',
      canonical_ingredients_json TEXT NOT NULL DEFAULT '[]',
      meal_slot TEXT NOT NULL,
      eaten_date TEXT NOT NULL,
      eaten_time TEXT NOT NULL,
      uploaded_at TEXT,
      confirmed_at TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_confirmed_meals_profile_date
      ON confirmed_meals(profile_id, eaten_date DESC);

    CREATE TABLE IF NOT EXISTS patient_memories (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      memory_key TEXT NOT NULL,
      summary_text TEXT NOT NULL,
      structured_value_json TEXT NOT NULL DEFAULT '{}',
      source_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'unconfirmed',
      confirmation_mode TEXT,
      supporting_records_json TEXT NOT NULL DEFAULT '[]',
      relevant_dates_json TEXT NOT NULL DEFAULT '[]',
      confidence_count INTEGER NOT NULL DEFAULT 0,
      dismissed_count INTEGER NOT NULL DEFAULT 0,
      dismissed_at TEXT,
      cooldown_until TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(profile_id, memory_key)
    );

    CREATE TABLE IF NOT EXISTS agent_follow_ups (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      surface TEXT NOT NULL,
      follow_up_type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      memory_id TEXT REFERENCES patient_memories(id) ON DELETE SET NULL,
      dedupe_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      dismissed_at TEXT,
      cooldown_until TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_follow_ups_pending_dedupe
      ON agent_follow_ups(profile_id, dedupe_key)
      WHERE status = 'pending';

    CREATE TABLE IF NOT EXISTS agent_events (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      source_table TEXT NOT NULL,
      source_record_id TEXT NOT NULL,
      event_fingerprint TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending',
      attempt_count INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 2,
      lease_token TEXT,
      lease_expires_at TEXT,
      next_retry_at TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_agent_events_status_retry
      ON agent_events(status, next_retry_at);

    CREATE INDEX IF NOT EXISTS idx_agent_events_profile_fp
      ON agent_events(profile_id, event_fingerprint);

    CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES agent_events(id) ON DELETE CASCADE,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      attempt_number INTEGER NOT NULL,
      status TEXT NOT NULL,
      tool_calls_json TEXT NOT NULL DEFAULT '[]',
      follow_ups_upserted INTEGER NOT NULL DEFAULT 0,
      memories_upserted INTEGER NOT NULL DEFAULT 0,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      thought_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      error_code TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS interaction_cache (
      cache_key TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      result_json TEXT NOT NULL,
      source_version TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_interaction_cache_profile
      ON interaction_cache(profile_id);

    CREATE TABLE IF NOT EXISTS image_extraction_cache (
      cache_key TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      result_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS grocery_receipts (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      receipt_label TEXT NOT NULL,
      receipt_date TEXT NOT NULL,
      image_sha256 TEXT,
      uploaded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS grocery_receipt_items (
      id TEXT PRIMARY KEY,
      receipt_id TEXT NOT NULL REFERENCES grocery_receipts(id) ON DELETE CASCADE,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      raw_name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      canonical_key TEXT NOT NULL,
      quantity_note TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS available_groceries (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      display_name TEXT NOT NULL,
      canonical_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'available',
      source_receipt_item_ids_json TEXT NOT NULL DEFAULT '[]',
      confirmed_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(profile_id, canonical_key)
    );

    CREATE TABLE IF NOT EXISTS llm_usage_logs (
      id TEXT PRIMARY KEY,
      workflow_name TEXT NOT NULL,
      profile_id TEXT,
      run_id TEXT,
      model TEXT NOT NULL,
      execution_mode TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      thought_tokens INTEGER NOT NULL DEFAULT 0,
      cached_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      tool_rounds INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_llm_usage_workflow
      ON llm_usage_logs(workflow_name, created_at DESC);
  `);

  seedJaneDoeAllergiesOnce(db);
  migrateAllProfileRoutineMemories(db);
}

function seedJaneDoeAllergiesOnce(db: Database.Database): void {
  const already = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'jane_doe_allergies_v2'`)
    .get() as { value: string } | undefined;
  if (already) return;

  const jane = db
    .prepare(`SELECT id, allergies_json FROM profiles WHERE id = 'profile_jane_doe'`)
    .get() as { id: string; allergies_json: string } | undefined;
  if (!jane) return;

  let existing: PatientAllergy[] = [];
  try {
    const parsed = JSON.parse(jane.allergies_json || '[]');
    if (Array.isArray(parsed)) existing = parsed;
  } catch {
    existing = [];
  }

  const shellfishAllergy: PatientAllergy = {
    id: 'allergy_jane_shellfish',
    substance: 'Shellfish',
    reaction: 'Hives / skin rash',
    severity: 'moderate',
    provenance: 'pharmacy_record',
    recordedAt: '2025-11-12',
  };

  if (existing.length === 0) {
    db.prepare(`UPDATE profiles SET allergies_json = ? WHERE id = 'profile_jane_doe'`).run(
      JSON.stringify([shellfishAllergy])
    );
  } else if (existing.some((a) => a.id === 'allergy_jane_penicillin')) {
    const migrated = existing.map((a) =>
      a.id === 'allergy_jane_penicillin' ? shellfishAllergy : a
    );
    db.prepare(`UPDATE profiles SET allergies_json = ? WHERE id = 'profile_jane_doe'`).run(
      JSON.stringify(migrated)
    );
    invalidateProfileInteractionCache(db, 'profile_jane_doe');
  }

  db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('jane_doe_allergies_v2', ?)`).run(
    new Date().toISOString()
  );
}

/**
 * Safely migrates existing profile routine fields into patient_memories without
 * mislabeling unedited template defaults as patient_confirmed.
 */
export function migrateProfileRoutineMemories(db: Database.Database, profileId: string): void {
  const row = db
    .prepare(
      `SELECT id, template_id, is_default_demo, breakfast_time, lunch_time, dinner_time,
              bedtime, habits_notes, routine_saved_by_patient_at, created_at
       FROM profiles WHERE id = ?`
    )
    .get(profileId) as Record<string, unknown> | undefined;
  if (!row) return;

  const templateMap = new Map(SYNTHETIC_TEMPLATES.map((t) => [t.templateId, t]));
  const tpl =
    Number(row.is_default_demo) === 1
      ? JANE_DOE_PROFILE
      : row.template_id
      ? templateMap.get(String(row.template_id))
      : undefined;

  const patientSaved = Boolean(row.routine_saved_by_patient_at);
  const nowIso = new Date().toISOString();

  const entries: Array<{
    memoryKey: string;
    category: MemoryCategory;
    label: string;
    currentValue: string;
    templateDefault: string | undefined;
    structuredKey: string;
    slot?: MealSlot | 'bedtime';
  }> = [
    {
      memoryKey: 'routine:meal_time:breakfast',
      category: 'meal_time',
      label: 'Breakfast',
      currentValue: String(row.breakfast_time ?? ''),
      templateDefault: tpl?.breakfastTime,
      structuredKey: 'time',
      slot: 'breakfast',
    },
    {
      memoryKey: 'routine:meal_time:lunch',
      category: 'meal_time',
      label: 'Lunch',
      currentValue: String(row.lunch_time ?? ''),
      templateDefault: tpl?.lunchTime,
      structuredKey: 'time',
      slot: 'lunch',
    },
    {
      memoryKey: 'routine:meal_time:dinner',
      category: 'meal_time',
      label: 'Dinner',
      currentValue: String(row.dinner_time ?? ''),
      templateDefault: tpl?.dinnerTime,
      structuredKey: 'time',
      slot: 'dinner',
    },
    {
      memoryKey: 'routine:meal_time:bedtime',
      category: 'meal_time',
      label: 'Bedtime',
      currentValue: String(row.bedtime ?? ''),
      templateDefault: tpl?.bedtime,
      structuredKey: 'time',
      slot: 'bedtime',
    },
  ];

  const insertIfMissing = db.prepare(
    `INSERT OR IGNORE INTO patient_memories (
      id, profile_id, category, memory_key, summary_text, structured_value_json,
      source_type, status, confirmation_mode, supporting_records_json, relevant_dates_json,
      confidence_count, dismissed_count, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
  );

  for (const item of entries) {
    if (!item.currentValue) continue;
    const isModifiedFromTemplate =
      item.templateDefault !== undefined && item.currentValue !== item.templateDefault;
    const isPatientConfirmed = patientSaved || isModifiedFromTemplate;

    const sourceType: MemoryProvenance = isPatientConfirmed
      ? 'patient_confirmed'
      : 'template_default';
    const status: MemoryStatus = isPatientConfirmed ? 'confirmed' : 'unconfirmed';
    const confirmationMode: MemoryConfirmationMode = isPatientConfirmed ? 'explicit_manual' : null;

    insertIfMissing.run(
      `mem_${crypto.randomUUID().slice(0, 12)}`,
      profileId,
      item.category,
      item.memoryKey,
      `${item.label} around ${item.currentValue}`,
      JSON.stringify({ slot: item.slot, [item.structuredKey]: item.currentValue, label: item.label }),
      sourceType,
      status,
      confirmationMode,
      JSON.stringify([]),
      JSON.stringify([]),
      isPatientConfirmed ? 1 : 0,
      nowIso,
      nowIso
    );
  }

  const habitsNotes = String(row.habits_notes ?? '').trim();
  if (habitsNotes) {
    const isModifiedFromTemplate =
      tpl?.habitsNotes !== undefined && habitsNotes !== tpl.habitsNotes.trim();
    const isPatientConfirmed = patientSaved || isModifiedFromTemplate;
    insertIfMissing.run(
      `mem_${crypto.randomUUID().slice(0, 12)}`,
      profileId,
      'preference',
      'routine:habits_notes',
      habitsNotes,
      JSON.stringify({ note: habitsNotes, label: 'Daily foods & drinks' }),
      isPatientConfirmed ? 'patient_confirmed' : 'template_default',
      isPatientConfirmed ? 'confirmed' : 'unconfirmed',
      isPatientConfirmed ? 'explicit_manual' : null,
      JSON.stringify([]),
      JSON.stringify([]),
      isPatientConfirmed ? 1 : 0,
      nowIso,
      nowIso
    );
  }
}

export function migrateAllProfileRoutineMemories(db: Database.Database): void {
  const rows = db.prepare(`SELECT id FROM profiles`).all() as Array<{ id: string }>;
  for (const r of rows) {
    migrateProfileRoutineMemories(db, r.id);
  }
}

export function parseAllergiesJson(raw: unknown): PatientAllergy[] {
  try {
    const parsed = JSON.parse(String(raw ?? '[]'));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((a) => a && typeof a === 'object' && typeof a.substance === 'string')
      .map((a) => ({
        id: String(a.id || `allergy_${crypto.randomUUID().slice(0, 8)}`),
        substance: String(a.substance).trim(),
        reaction: String(a.reaction ?? '').trim(),
        severity: (['mild', 'moderate', 'severe', 'unspecified'].includes(a.severity)
          ? a.severity
          : 'unspecified') as AllergySeverity,
        provenance: (a.provenance === 'pharmacy_record'
          ? 'pharmacy_record'
          : 'patient_confirmed') as AllergyProvenance,
        recordedAt: String(a.recordedAt || new Date().toISOString().slice(0, 10)),
      }));
  } catch {
    return [];
  }
}

export function parseStringArrayJson(raw: unknown): string[] {
  try {
    const parsed = JSON.parse(String(raw ?? '[]'));
    if (!Array.isArray(parsed)) return [];
    return parsed.map((v) => String(v).trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function assertProfileExists(db: Database.Database, profileId: string): Record<string, unknown> {
  const row = db
    .prepare(`SELECT * FROM profiles WHERE id = ?`)
    .get(profileId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new AgentValidationError('Patient profile not found.', 404);
  }
  return row;
}

// --- Transactional Outbox & Interaction Cache Helpers ---

export function invalidateProfileInteractionCache(db: Database.Database, profileId: string): number {
  const info = db.prepare(`DELETE FROM interaction_cache WHERE profile_id = ?`).run(profileId);
  return info.changes;
}

export function enqueueAgentEventInTx(
  db: Database.Database,
  params: {
    profileId: string;
    eventType: string;
    sourceTable: string;
    sourceRecordId: string;
    eventFingerprint: string;
    payload?: Record<string, unknown>;
  }
): string {
  const cfg = getAgentConfig();
  const id = `evt_${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO agent_events (
      id, profile_id, event_type, source_table, source_record_id, event_fingerprint,
      payload_json, status, attempt_count, max_attempts, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?)`
  ).run(
    id,
    params.profileId,
    params.eventType,
    params.sourceTable,
    params.sourceRecordId,
    params.eventFingerprint,
    JSON.stringify(params.payload ?? {}),
    cfg.maxRetries + 1,
    nowIso,
    nowIso
  );
  return id;
}

// --- Allergies & Dietary Preferences ---

export function addProfileAllergy(
  db: Database.Database,
  profileId: string,
  input: {
    substance: string;
    reaction?: string;
    severity?: AllergySeverity;
    provenance?: AllergyProvenance;
  }
): PatientAllergy {
  const substance = input.substance.trim();
  if (!substance) {
    throw new AgentValidationError('Please enter an allergy substance.');
  }

  let created!: PatientAllergy;
  const txn = db.transaction(() => {
    const profile = assertProfileExists(db, profileId);
    const existing = parseAllergiesJson(profile.allergies_json);
    if (existing.some((a) => a.substance.toLowerCase() === substance.toLowerCase())) {
      throw new AgentValidationError('That allergy is already recorded.');
    }

    created = {
      id: `alg_${crypto.randomUUID().slice(0, 10)}`,
      substance,
      reaction: (input.reaction ?? '').trim(),
      severity: input.severity ?? 'unspecified',
      provenance: input.provenance ?? 'patient_confirmed',
      recordedAt: new Date().toISOString().slice(0, 10),
    };

    const next = [...existing, created];
    db.prepare(`UPDATE profiles SET allergies_json = ? WHERE id = ?`).run(
      JSON.stringify(next),
      profileId
    );
    invalidateProfileInteractionCache(db, profileId);

    const fp = crypto
      .createHash('sha256')
      .update(`${profileId}|allergy_added|${created.id}|${created.substance}`)
      .digest('hex')
      .slice(0, 24);
    enqueueAgentEventInTx(db, {
      profileId,
      eventType: 'allergy_changed',
      sourceTable: 'profiles',
      sourceRecordId: created.id,
      eventFingerprint: fp,
      payload: { action: 'added', substance: created.substance },
    });
  });

  txn();
  return created;
}

export function updateProfileAllergy(
  db: Database.Database,
  profileId: string,
  allergyId: string,
  updates: {
    substance?: string;
    reaction?: string;
    severity?: AllergySeverity;
  }
): PatientAllergy {
  let updated!: PatientAllergy;
  const txn = db.transaction(() => {
    const profile = assertProfileExists(db, profileId);
    const existing = parseAllergiesJson(profile.allergies_json);
    const idx = existing.findIndex((a) => a.id === allergyId);
    if (idx === -1) {
      throw new AgentValidationError('Allergy record not found.', 404);
    }
    const current = existing[idx];
    const nextSubstance = (updates.substance ?? current.substance).trim();
    if (!nextSubstance) {
      throw new AgentValidationError('Allergy substance cannot be empty.');
    }

    updated = {
      ...current,
      substance: nextSubstance,
      reaction: updates.reaction !== undefined ? updates.reaction.trim() : current.reaction,
      severity: updates.severity ?? current.severity,
    };
    const next = [...existing];
    next[idx] = updated;
    db.prepare(`UPDATE profiles SET allergies_json = ? WHERE id = ?`).run(
      JSON.stringify(next),
      profileId
    );
    invalidateProfileInteractionCache(db, profileId);

    const fp = crypto
      .createHash('sha256')
      .update(`${profileId}|allergy_updated|${updated.id}|${updated.substance}|${updated.severity}`)
      .digest('hex')
      .slice(0, 24);
    enqueueAgentEventInTx(db, {
      profileId,
      eventType: 'allergy_changed',
      sourceTable: 'profiles',
      sourceRecordId: updated.id,
      eventFingerprint: fp,
      payload: { action: 'updated', substance: updated.substance },
    });
  });

  txn();
  return updated;
}

export function deleteProfileAllergy(
  db: Database.Database,
  profileId: string,
  allergyId: string
): void {
  const txn = db.transaction(() => {
    const profile = assertProfileExists(db, profileId);
    const existing = parseAllergiesJson(profile.allergies_json);
    const target = existing.find((a) => a.id === allergyId);
    if (!target) {
      throw new AgentValidationError('Allergy record not found.', 404);
    }
    const next = existing.filter((a) => a.id !== allergyId);
    db.prepare(`UPDATE profiles SET allergies_json = ? WHERE id = ?`).run(
      JSON.stringify(next),
      profileId
    );
    invalidateProfileInteractionCache(db, profileId);

    const fp = crypto
      .createHash('sha256')
      .update(`${profileId}|allergy_deleted|${allergyId}`)
      .digest('hex')
      .slice(0, 24);
    enqueueAgentEventInTx(db, {
      profileId,
      eventType: 'allergy_changed',
      sourceTable: 'profiles',
      sourceRecordId: allergyId,
      eventFingerprint: fp,
      payload: { action: 'deleted', substance: target.substance },
    });
  });
  txn();
}

export function updateProfileDietaryPreferences(
  db: Database.Database,
  profileId: string,
  preferences: string[]
): string[] {
  const cleaned = Array.from(
    new Set(preferences.map((p) => p.trim()).filter(Boolean))
  ).slice(0, 12);

  const txn = db.transaction(() => {
    assertProfileExists(db, profileId);
    db.prepare(`UPDATE profiles SET dietary_preferences_json = ? WHERE id = ?`).run(
      JSON.stringify(cleaned),
      profileId
    );
    if (cleaned.length > 0) {
      const nowIso = new Date().toISOString();
      db.prepare(
        `INSERT INTO patient_memories (
          id, profile_id, category, memory_key, summary_text, structured_value_json,
          source_type, status, confirmation_mode, supporting_records_json, relevant_dates_json,
          confidence_count, dismissed_count, created_at, updated_at
        ) VALUES (?, ?, 'preference', 'dietary:preferences', ?, ?, 'patient_confirmed', 'confirmed', 'explicit_manual', '[]', '[]', 1, 0, ?, ?)
        ON CONFLICT(profile_id, memory_key) DO UPDATE SET
          summary_text = excluded.summary_text,
          structured_value_json = excluded.structured_value_json,
          source_type = 'patient_confirmed',
          status = 'confirmed',
          confirmation_mode = 'explicit_manual',
          updated_at = excluded.updated_at`
      ).run(
        `mem_${crypto.randomUUID().slice(0, 12)}`,
        profileId,
        `Dietary preferences: ${cleaned.join(', ')}`,
        JSON.stringify({ preferences: cleaned }),
        nowIso,
        nowIso
      );
    }
  });
  txn();
  return cleaned;
}

// --- Confirmed Meals (Strictly separate from checks/searches and purchased/available groceries) ---

function mapConfirmedMealRow(r: Record<string, unknown>): ConfirmedMeal {
  return {
    id: String(r.id),
    profileId: String(r.profile_id),
    sourceCheckId: r.source_check_id === null ? null : String(r.source_check_id),
    sourceRecipeId: r.source_recipe_id === null ? null : String(r.source_recipe_id),
    mealLabel: String(r.meal_label),
    confirmedIngredients: parseStringArrayJson(r.confirmed_ingredients_json),
    canonicalIngredients: parseStringArrayJson(r.canonical_ingredients_json),
    mealSlot: (['breakfast', 'lunch', 'dinner', 'snack'].includes(String(r.meal_slot))
      ? String(r.meal_slot)
      : 'snack') as MealSlot,
    eatenDate: String(r.eaten_date),
    eatenTime: String(r.eaten_time),
    uploadedAt: r.uploaded_at === null ? null : String(r.uploaded_at),
    confirmedAt: String(r.confirmed_at),
    notes: String(r.notes ?? ''),
  };
}

export function listConfirmedMeals(
  db: Database.Database,
  profileId: string,
  limit = 60
): ConfirmedMeal[] {
  const rows = db
    .prepare(
      `SELECT * FROM confirmed_meals
       WHERE profile_id = ?
       ORDER BY eaten_date DESC, eaten_time DESC, confirmed_at DESC
       LIMIT ?`
    )
    .all(profileId, limit) as Array<Record<string, unknown>>;
  return rows.map(mapConfirmedMealRow);
}

export function addConfirmedMeal(
  db: Database.Database,
  profileId: string,
  input: {
    mealLabel?: string;
    confirmedIngredients: string[];
    mealSlot?: MealSlot;
    eatenDate: string;
    eatenTime: string;
    uploadedAt?: string | null;
    sourceCheckId?: string | null;
    sourceRecipeId?: string | null;
    notes?: string;
    clientToday?: string;
  }
): { meal: ConfirmedMeal; eventId: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.eatenDate)) {
    throw new AgentValidationError('Please choose a valid meal date.');
  }
  if (!/^\d{2}:\d{2}$/.test(input.eatenTime)) {
    throw new AgentValidationError('Please choose a valid meal time (HH:MM).');
  }
  if (input.clientToday && input.eatenDate > input.clientToday) {
    throw new AgentValidationError('You cannot log a meal for a future date.');
  }
  const ingredients = Array.from(
    new Set(input.confirmedIngredients.map((i) => i.trim()).filter(Boolean))
  );
  if (ingredients.length === 0) {
    throw new AgentValidationError('Confirm at least one ingredient before marking a meal eaten.');
  }

  const canonicalKeys = Array.from(
    new Set(ingredients.map((ing) => canonicalizeFoodItem(ing).canonicalKey))
  );
  const mealSlot = input.mealSlot ?? inferMealSlotFromTime(input.eatenTime);
  const mealLabel =
    (input.mealLabel ?? '').trim() || ingredients.slice(0, 3).join(', ');
  const id = `meal_${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();

  let eventId = '';
  let savedMeal!: ConfirmedMeal;

  const txn = db.transaction(() => {
    assertProfileExists(db, profileId);
    db.prepare(
      `INSERT INTO confirmed_meals (
        id, profile_id, source_check_id, source_recipe_id, meal_label,
        confirmed_ingredients_json, canonical_ingredients_json, meal_slot,
        eaten_date, eaten_time, uploaded_at, confirmed_at, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      profileId,
      input.sourceCheckId ?? null,
      input.sourceRecipeId ?? null,
      mealLabel,
      JSON.stringify(ingredients),
      JSON.stringify(canonicalKeys),
      mealSlot,
      input.eatenDate,
      input.eatenTime,
      input.uploadedAt ?? null,
      nowIso,
      (input.notes ?? '').trim()
    );

    const fp = crypto
      .createHash('sha256')
      .update(
        `${profileId}|meal_confirmed|${input.eatenDate}|${input.eatenTime}|${mealSlot}|${canonicalKeys
          .slice()
          .sort()
          .join(',')}`
      )
      .digest('hex')
      .slice(0, 24);

    eventId = enqueueAgentEventInTx(db, {
      profileId,
      eventType: 'meal_confirmed',
      sourceTable: 'confirmed_meals',
      sourceRecordId: id,
      eventFingerprint: fp,
      payload: {
        mealId: id,
        eatenDate: input.eatenDate,
        eatenTime: input.eatenTime,
        mealSlot,
        canonicalIngredients: canonicalKeys,
      },
    });

    const row = db
      .prepare(`SELECT * FROM confirmed_meals WHERE id = ? AND profile_id = ?`)
      .get(id, profileId) as Record<string, unknown>;
    savedMeal = mapConfirmedMealRow(row);
  });

  txn();
  return { meal: savedMeal, eventId };
}

export function deleteConfirmedMeal(
  db: Database.Database,
  profileId: string,
  mealId: string
): void {
  const txn = db.transaction(() => {
    const existing = db
      .prepare(`SELECT id FROM confirmed_meals WHERE id = ? AND profile_id = ?`)
      .get(mealId, profileId);
    if (!existing) {
      throw new AgentValidationError('Confirmed meal log not found.', 404);
    }

    db.prepare(`DELETE FROM confirmed_meals WHERE id = ? AND profile_id = ?`).run(
      mealId,
      profileId
    );
    reconcileMemoriesAfterMealMutationInTx(db, profileId, mealId);
  });

  txn();
}

/**
 * Reconciles memories whenever a confirmed meal is deleted or modified:
 * - Inferred patterns ('inferred_pattern', unconfirmed) drop to 'stale' if < 3 distinct days remain,
 *   superseding pending follow-ups referencing them.
 * - Independently patient_confirmed habits prune deleted meal IDs from supportingRecords
 *   while RETAINING confirmed status.
 */
export function reconcileMemoriesAfterMealMutationInTx(
  db: Database.Database,
  profileId: string,
  removedMealId?: string
): void {
  const nowIso = new Date().toISOString();
  const memories = listPatientMemories(db, profileId);
  const allMeals = listConfirmedMeals(db, profileId, 200);
  const mealById = new Map(allMeals.map((m) => [m.id, m]));

  const updateMem = db.prepare(
    `UPDATE patient_memories
     SET supporting_records_json = ?, relevant_dates_json = ?, confidence_count = ?,
         status = ?, updated_at = ?
     WHERE id = ? AND profile_id = ?`
  );
  const supersedeFollowUps = db.prepare(
    `UPDATE agent_follow_ups
     SET status = 'superseded', resolved_at = ?
     WHERE profile_id = ? AND memory_id = ? AND status = 'pending'`
  );

  for (const mem of memories) {
    const hadMealRefs = mem.supportingRecords.some((r) => r.table === 'confirmed_meals');
    if (!hadMealRefs) continue;

    const validRefs = mem.supportingRecords.filter((ref) => {
      if (ref.table !== 'confirmed_meals') return true;
      if (removedMealId && ref.id === removedMealId) return false;
      return mealById.has(ref.id);
    });

    const distinctMealDates = Array.from(
      new Set(
        validRefs
          .filter((r) => r.table === 'confirmed_meals')
          .map((r) => mealById.get(r.id)?.eatenDate ?? r.date)
          .filter(Boolean)
      )
    ).sort();

    // Check rolling 14-day distinct-day support anchored at newest remaining date
    let recentDistinctCount = 0;
    if (distinctMealDates.length > 0) {
      const latestDate = distinctMealDates[distinctMealDates.length - 1];
      const windowStart = subtractDaysFromLocalDate(latestDate, 13);
      recentDistinctCount = distinctMealDates.filter((d) => d >= windowStart && d <= latestDate).length;
    }

    if (mem.sourceType === 'inferred_pattern' && mem.status === 'unconfirmed') {
      const nextStatus: MemoryStatus = recentDistinctCount >= 3 ? 'unconfirmed' : 'stale';
      updateMem.run(
        JSON.stringify(validRefs),
        JSON.stringify(distinctMealDates),
        recentDistinctCount,
        nextStatus,
        nowIso,
        mem.id,
        profileId
      );
      if (nextStatus === 'stale') {
        supersedeFollowUps.run(nowIso, profileId, mem.id);
      }
    } else if (mem.sourceType === 'patient_confirmed') {
      // Retain patient-confirmed habit intact; only prune stale supporting IDs honestly
      updateMem.run(
        JSON.stringify(validRefs),
        JSON.stringify(distinctMealDates),
        recentDistinctCount,
        mem.status,
        nowIso,
        mem.id,
        profileId
      );
    }
  }
}

// --- Traceable Patient Memories ---

function mapMemoryRow(r: Record<string, unknown>): PatientMemory {
  let structuredValue: Record<string, unknown> = {};
  let supportingRecords: SupportingRecordRef[] = [];
  let relevantDates: string[] = [];
  try {
    structuredValue = JSON.parse(String(r.structured_value_json ?? '{}'));
  } catch {
    structuredValue = {};
  }
  try {
    const parsed = JSON.parse(String(r.supporting_records_json ?? '[]'));
    if (Array.isArray(parsed)) supportingRecords = parsed;
  } catch {
    supportingRecords = [];
  }
  try {
    relevantDates = parseStringArrayJson(r.relevant_dates_json);
  } catch {
    relevantDates = [];
  }
  return {
    id: String(r.id),
    profileId: String(r.profile_id),
    category: String(r.category) as MemoryCategory,
    memoryKey: String(r.memory_key),
    summaryText: String(r.summary_text),
    structuredValue,
    sourceType: String(r.source_type) as MemoryProvenance,
    status: String(r.status) as MemoryStatus,
    confirmationMode:
      r.confirmation_mode === null ? null : (String(r.confirmation_mode) as MemoryConfirmationMode),
    supportingRecords,
    relevantDates,
    confidenceCount: Number(r.confidence_count ?? 0),
    dismissedCount: Number(r.dismissed_count ?? 0),
    dismissedAt: r.dismissed_at === null ? null : String(r.dismissed_at),
    cooldownUntil: r.cooldown_until === null ? null : String(r.cooldown_until),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function listPatientMemories(db: Database.Database, profileId: string): PatientMemory[] {
  const rows = db
    .prepare(
      `SELECT * FROM patient_memories
       WHERE profile_id = ?
       ORDER BY
         CASE status WHEN 'confirmed' THEN 1 WHEN 'unconfirmed' THEN 2 WHEN 'dismissed' THEN 3 ELSE 4 END,
         updated_at DESC`
    )
    .all(profileId) as Array<Record<string, unknown>>;
  return rows.map(mapMemoryRow);
}

/**
 * Idempotent propose-only write for inferred memories.
 * NEVER overwrites a patient_confirmed or pharmacy_record memory.
 */
export function upsertInferredMemory(
  db: Database.Database,
  profileId: string,
  input: {
    category: MemoryCategory;
    memoryKey: string;
    summaryText: string;
    structuredValue: Record<string, unknown>;
    supportingRecords: SupportingRecordRef[];
    relevantDates: string[];
    confidenceCount: number;
  }
): { memory: PatientMemory; skippedProtected: boolean } {
  const nowIso = new Date().toISOString();
  const existingRow = db
    .prepare(`SELECT * FROM patient_memories WHERE profile_id = ? AND memory_key = ?`)
    .get(profileId, input.memoryKey) as Record<string, unknown> | undefined;

  if (existingRow) {
    const existing = mapMemoryRow(existingRow);
    // Protect patient_confirmed and pharmacy_record entries from being overwritten by inference
    if (existing.sourceType === 'patient_confirmed' || existing.sourceType === 'pharmacy_record') {
      return { memory: existing, skippedProtected: true };
    }
    // Respect permanent opt-out after 2 dismissals
    if (existing.dismissedCount >= 2) {
      return { memory: existing, skippedProtected: true };
    }

    // Merge supporting records idempotently by union
    const refMap = new Map<string, SupportingRecordRef>();
    for (const ref of [...existing.supportingRecords, ...input.supportingRecords]) {
      refMap.set(`${ref.table}:${ref.id}`, ref);
    }
    const mergedRefs = Array.from(refMap.values());
    const mergedDates = Array.from(new Set([...existing.relevantDates, ...input.relevantDates])).sort();

    db.prepare(
      `UPDATE patient_memories
       SET summary_text = ?, structured_value_json = ?, supporting_records_json = ?,
           relevant_dates_json = ?, confidence_count = ?, status = 'unconfirmed', updated_at = ?
       WHERE id = ? AND profile_id = ?`
    ).run(
      input.summaryText,
      JSON.stringify(input.structuredValue),
      JSON.stringify(mergedRefs),
      JSON.stringify(mergedDates),
      Math.max(existing.confidenceCount, input.confidenceCount),
      nowIso,
      existing.id,
      profileId
    );
    const refreshed = db
      .prepare(`SELECT * FROM patient_memories WHERE id = ? AND profile_id = ?`)
      .get(existing.id, profileId) as Record<string, unknown>;
    return { memory: mapMemoryRow(refreshed), skippedProtected: false };
  }

  const id = `mem_${crypto.randomUUID().slice(0, 12)}`;
  db.prepare(
    `INSERT INTO patient_memories (
      id, profile_id, category, memory_key, summary_text, structured_value_json,
      source_type, status, confirmation_mode, supporting_records_json, relevant_dates_json,
      confidence_count, dismissed_count, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'inferred_pattern', 'unconfirmed', NULL, ?, ?, ?, 0, ?, ?)`
  ).run(
    id,
    profileId,
    input.category,
    input.memoryKey,
    input.summaryText,
    JSON.stringify(input.structuredValue),
    JSON.stringify(input.supportingRecords),
    JSON.stringify(Array.from(new Set(input.relevantDates)).sort()),
    input.confidenceCount,
    nowIso,
    nowIso
  );

  const created = db
    .prepare(`SELECT * FROM patient_memories WHERE id = ? AND profile_id = ?`)
    .get(id, profileId) as Record<string, unknown>;
  return { memory: mapMemoryRow(created), skippedProtected: false };
}

function syncProfileRoutineColumnIfApplicable(
  db: Database.Database,
  profileId: string,
  memoryKey: string,
  structuredValue: Record<string, unknown>,
  summaryText: string,
  nowIso: string
): void {
  const timeVal = typeof structuredValue.time === 'string' ? structuredValue.time : null;
  if (memoryKey === 'routine:meal_time:breakfast' && timeVal) {
    db.prepare(
      `UPDATE profiles SET breakfast_time = ?, routine_saved_by_patient_at = ? WHERE id = ?`
    ).run(timeVal, nowIso, profileId);
  } else if (memoryKey === 'routine:meal_time:lunch' && timeVal) {
    db.prepare(
      `UPDATE profiles SET lunch_time = ?, routine_saved_by_patient_at = ? WHERE id = ?`
    ).run(timeVal, nowIso, profileId);
  } else if (memoryKey === 'routine:meal_time:dinner' && timeVal) {
    db.prepare(
      `UPDATE profiles SET dinner_time = ?, routine_saved_by_patient_at = ? WHERE id = ?`
    ).run(timeVal, nowIso, profileId);
  } else if (memoryKey === 'routine:meal_time:bedtime' && timeVal) {
    db.prepare(
      `UPDATE profiles SET bedtime = ?, routine_saved_by_patient_at = ? WHERE id = ?`
    ).run(timeVal, nowIso, profileId);
  } else if (memoryKey === 'routine:habits_notes') {
    const noteVal = typeof structuredValue.note === 'string' ? structuredValue.note : summaryText;
    db.prepare(
      `UPDATE profiles SET habits_notes = ?, routine_saved_by_patient_at = ? WHERE id = ?`
    ).run(noteVal, nowIso, profileId);
  }
}

export function confirmOrEditPatientMemory(
  db: Database.Database,
  profileId: string,
  memoryId: string,
  updates?: {
    summaryText?: string;
    time?: string;
    note?: string;
  }
): PatientMemory {
  let updated!: PatientMemory;
  const txn = db.transaction(() => {
    const row = db
      .prepare(`SELECT * FROM patient_memories WHERE id = ? AND profile_id = ?`)
      .get(memoryId, profileId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new AgentValidationError('Remembered habit not found.', 404);
    }
    const current = mapMemoryRow(row);
    const nowIso = new Date().toISOString();

    const nextStructured = { ...current.structuredValue };
    let nextSummary = updates?.summaryText?.trim() || current.summaryText;

    if (updates?.time && /^\d{2}:\d{2}$/.test(updates.time)) {
      nextStructured.time = updates.time;
      nextStructured.typicalTime = updates.time;
      if (!updates.summaryText) {
        const label =
          typeof nextStructured.label === 'string'
            ? nextStructured.label
            : typeof nextStructured.itemLabel === 'string'
            ? nextStructured.itemLabel
            : 'Usual habit';
        nextSummary = `${label} around ${updates.time}`;
      }
    }
    if (updates?.note !== undefined) {
      nextStructured.note = updates.note.trim();
      if (!updates.summaryText && updates.note.trim()) {
        nextSummary = updates.note.trim();
      }
    }

    const confirmationMode: MemoryConfirmationMode =
      current.sourceType === 'inferred_pattern' ? 'confirmed_from_inference' : 'explicit_manual';

    db.prepare(
      `UPDATE patient_memories
       SET summary_text = ?, structured_value_json = ?, source_type = 'patient_confirmed',
           status = 'confirmed', confirmation_mode = ?, updated_at = ?
       WHERE id = ? AND profile_id = ?`
    ).run(
      nextSummary,
      JSON.stringify(nextStructured),
      confirmationMode,
      nowIso,
      memoryId,
      profileId
    );

    syncProfileRoutineColumnIfApplicable(
      db,
      profileId,
      current.memoryKey,
      nextStructured,
      nextSummary,
      nowIso
    );

    // Mark any pending habit_confirm follow-ups for this memory as confirmed
    db.prepare(
      `UPDATE agent_follow_ups
       SET status = 'confirmed', resolved_at = ?
       WHERE profile_id = ? AND memory_id = ? AND status = 'pending' AND follow_up_type = 'habit_confirm'`
    ).run(nowIso, profileId, memoryId);

    const refreshed = db
      .prepare(`SELECT * FROM patient_memories WHERE id = ? AND profile_id = ?`)
      .get(memoryId, profileId) as Record<string, unknown>;
    updated = mapMemoryRow(refreshed);
  });
  txn();
  return updated;
}

export function addManualHabitMemory(
  db: Database.Database,
  profileId: string,
  input: {
    summaryText: string;
    category?: MemoryCategory;
    time?: string;
  }
): PatientMemory {
  const summaryText = input.summaryText.trim();
  if (!summaryText) {
    throw new AgentValidationError('Please enter a habit description.');
  }
  const id = `mem_${crypto.randomUUID().slice(0, 12)}`;
  const keySlug = summaryText
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 40);
  const memoryKey = `manual:${keySlug || id}`;
  const nowIso = new Date().toISOString();

  const structured: Record<string, unknown> = { label: summaryText };
  if (input.time && /^\d{2}:\d{2}$/.test(input.time)) {
    structured.time = input.time;
    structured.typicalTime = input.time;
  }

  let created!: PatientMemory;
  const txn = db.transaction(() => {
    assertProfileExists(db, profileId);
    db.prepare(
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
    ).run(
      id,
      profileId,
      input.category ?? 'preference',
      memoryKey,
      summaryText,
      JSON.stringify(structured),
      nowIso,
      nowIso
    );
    const row = db
      .prepare(`SELECT * FROM patient_memories WHERE profile_id = ? AND memory_key = ?`)
      .get(profileId, memoryKey) as Record<string, unknown>;
    created = mapMemoryRow(row);
  });
  txn();
  return created;
}

export function dismissPatientMemory(
  db: Database.Database,
  profileId: string,
  memoryId: string
): PatientMemory {
  let updated!: PatientMemory;
  const txn = db.transaction(() => {
    const row = db
      .prepare(`SELECT * FROM patient_memories WHERE id = ? AND profile_id = ?`)
      .get(memoryId, profileId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new AgentValidationError('Remembered habit not found.', 404);
    }
    const current = mapMemoryRow(row);
    const nowIso = new Date().toISOString();
    const nextDismissCount = current.dismissedCount + 1;
    const cooldownUntil = nextDismissCount >= 2 ? null : addDaysToIso(nowIso, 14);

    db.prepare(
      `UPDATE patient_memories
       SET status = 'dismissed', dismissed_count = ?, dismissed_at = ?, cooldown_until = ?, updated_at = ?
       WHERE id = ? AND profile_id = ?`
    ).run(nextDismissCount, nowIso, cooldownUntil, nowIso, memoryId, profileId);

    db.prepare(
      `UPDATE agent_follow_ups
       SET status = 'dismissed', dismissed_at = ?, cooldown_until = ?, resolved_at = ?
       WHERE profile_id = ? AND memory_id = ? AND status = 'pending'`
    ).run(nowIso, cooldownUntil, nowIso, profileId, memoryId);

    const refreshed = db
      .prepare(`SELECT * FROM patient_memories WHERE id = ? AND profile_id = ?`)
      .get(memoryId, profileId) as Record<string, unknown>;
    updated = mapMemoryRow(refreshed);
  });
  txn();
  return updated;
}

export function deletePatientMemory(
  db: Database.Database,
  profileId: string,
  memoryId: string
): void {
  const txn = db.transaction(() => {
    const row = db
      .prepare(`SELECT * FROM patient_memories WHERE id = ? AND profile_id = ?`)
      .get(memoryId, profileId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new AgentValidationError('Remembered habit not found.', 404);
    }
    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE agent_follow_ups
       SET status = 'superseded', resolved_at = ?
       WHERE profile_id = ? AND memory_id = ? AND status = 'pending'`
    ).run(nowIso, profileId, memoryId);
    db.prepare(`DELETE FROM patient_memories WHERE id = ? AND profile_id = ?`).run(
      memoryId,
      profileId
    );
  });
  txn();
}

// --- Agent Follow-Ups (Idempotent & Cooldown-Aware) ---

function mapFollowUpRow(r: Record<string, unknown>): AgentFollowUp {
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(String(r.payload_json ?? '{}'));
  } catch {
    payload = {};
  }
  return {
    id: String(r.id),
    profileId: String(r.profile_id),
    surface: String(r.surface) as AgentFollowUpSurface,
    followUpType: String(r.follow_up_type) as AgentFollowUpType,
    title: String(r.title),
    body: String(r.body),
    payload,
    memoryId: r.memory_id === null ? null : String(r.memory_id),
    dedupeKey: String(r.dedupe_key),
    status: String(r.status) as AgentFollowUpStatus,
    dismissedAt: r.dismissed_at === null ? null : String(r.dismissed_at),
    cooldownUntil: r.cooldown_until === null ? null : String(r.cooldown_until),
    createdAt: String(r.created_at),
    resolvedAt: r.resolved_at === null ? null : String(r.resolved_at),
  };
}

export function listAgentFollowUps(
  db: Database.Database,
  profileId: string,
  onlyPending = false
): AgentFollowUp[] {
  const sql = onlyPending
    ? `SELECT * FROM agent_follow_ups WHERE profile_id = ? AND status = 'pending' ORDER BY created_at DESC`
    : `SELECT * FROM agent_follow_ups WHERE profile_id = ? ORDER BY created_at DESC LIMIT 40`;
  const rows = db.prepare(sql).all(profileId) as Array<Record<string, unknown>>;
  return rows.map(mapFollowUpRow);
}

/**
 * Idempotent propose-only write for follow-ups and unsent pharmacist drafts.
 * Respects active pending dedupe_key, 14-day dismissal cooldown, and permanent 2nd-dismissal opt-out.
 */
export function upsertPendingFollowUp(
  db: Database.Database,
  profileId: string,
  input: {
    surface: AgentFollowUpSurface;
    followUpType: AgentFollowUpType;
    title: string;
    body: string;
    payload?: Record<string, unknown>;
    memoryId?: string | null;
    dedupeKey: string;
    allowAfterCooldownWithNewEvidence?: boolean;
    nowIso?: string;
  }
): { followUp: AgentFollowUp | null; created: boolean; suppressedReason?: string } {
  const nowIso = input.nowIso ?? new Date().toISOString();

  // Check active pending duplicate
  const pendingRow = db
    .prepare(
      `SELECT * FROM agent_follow_ups
       WHERE profile_id = ? AND dedupe_key = ? AND status = 'pending'`
    )
    .get(profileId, input.dedupeKey) as Record<string, unknown> | undefined;

  if (pendingRow) {
    // Idempotent update in place (safe on crash replay)
    db.prepare(
      `UPDATE agent_follow_ups
       SET title = ?, body = ?, payload_json = ?, memory_id = ?
       WHERE id = ? AND profile_id = ?`
    ).run(
      input.title,
      input.body,
      JSON.stringify(input.payload ?? {}),
      input.memoryId ?? null,
      String(pendingRow.id),
      profileId
    );
    const refreshed = db
      .prepare(`SELECT * FROM agent_follow_ups WHERE id = ?`)
      .get(String(pendingRow.id)) as Record<string, unknown>;
    return { followUp: mapFollowUpRow(refreshed), created: false };
  }

  // Check dismissal history & cooldown
  const dismissedRows = db
    .prepare(
      `SELECT * FROM agent_follow_ups
       WHERE profile_id = ? AND dedupe_key = ? AND status = 'dismissed'
       ORDER BY dismissed_at DESC`
    )
    .all(profileId, input.dedupeKey) as Array<Record<string, unknown>>;

  if (dismissedRows.length >= 2) {
    return { followUp: null, created: false, suppressedReason: 'permanently_dismissed' };
  }
  if (dismissedRows.length === 1) {
    const latest = mapFollowUpRow(dismissedRows[0]);
    if (latest.cooldownUntil && nowIso < latest.cooldownUntil) {
      return { followUp: null, created: false, suppressedReason: 'cooldown_active' };
    }
    if (!input.allowAfterCooldownWithNewEvidence) {
      return { followUp: null, created: false, suppressedReason: 'no_new_evidence' };
    }
  }

  const id = `fup_${crypto.randomUUID().slice(0, 12)}`;
  db.prepare(
    `INSERT INTO agent_follow_ups (
      id, profile_id, surface, follow_up_type, title, body, payload_json,
      memory_id, dedupe_key, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
  ).run(
    id,
    profileId,
    input.surface,
    input.followUpType,
    input.title,
    input.body,
    JSON.stringify(input.payload ?? {}),
    input.memoryId ?? null,
    input.dedupeKey,
    nowIso
  );

  const created = db
    .prepare(`SELECT * FROM agent_follow_ups WHERE id = ?`)
    .get(id) as Record<string, unknown>;
  return { followUp: mapFollowUpRow(created), created: true };
}

export function resolveAgentFollowUp(
  db: Database.Database,
  profileId: string,
  followUpId: string,
  action: 'confirm' | 'dismiss',
  options?: {
    editedTime?: string;
    editedSummary?: string;
    nowIso?: string;
  }
): AgentFollowUp {
  let resolved!: AgentFollowUp;
  const txn = db.transaction(() => {
    const row = db
      .prepare(`SELECT * FROM agent_follow_ups WHERE id = ? AND profile_id = ?`)
      .get(followUpId, profileId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new AgentValidationError('Follow-up item not found.', 404);
    }
    const current = mapFollowUpRow(row);
    const nowIso = options?.nowIso ?? new Date().toISOString();

    if (action === 'dismiss') {
      const cooldownUntil = addDaysToIso(nowIso, 14);
      db.prepare(
        `UPDATE agent_follow_ups
         SET status = 'dismissed', dismissed_at = ?, cooldown_until = ?, resolved_at = ?
         WHERE id = ? AND profile_id = ?`
      ).run(nowIso, cooldownUntil, nowIso, followUpId, profileId);

      if (current.memoryId) {
        const memRow = db
          .prepare(`SELECT dismissed_count FROM patient_memories WHERE id = ? AND profile_id = ?`)
          .get(current.memoryId, profileId) as { dismissed_count: number } | undefined;
        if (memRow) {
          db.prepare(
            `UPDATE patient_memories
             SET status = CASE WHEN source_type = 'inferred_pattern' THEN 'dismissed' ELSE status END,
                 dismissed_count = ?, dismissed_at = ?, cooldown_until = ?, updated_at = ?
             WHERE id = ? AND profile_id = ?`
          ).run(
            memRow.dismissed_count + 1,
            nowIso,
            cooldownUntil,
            nowIso,
            current.memoryId,
            profileId
          );
        }
      }
    } else {
      db.prepare(
        `UPDATE agent_follow_ups
         SET status = 'confirmed', resolved_at = ?
         WHERE id = ? AND profile_id = ?`
      ).run(nowIso, followUpId, profileId);

      if (current.memoryId && current.followUpType === 'habit_confirm') {
        confirmOrEditPatientMemory(db, profileId, current.memoryId, {
          time: options?.editedTime,
          summaryText: options?.editedSummary,
        });
      }
    }

    const refreshed = db
      .prepare(`SELECT * FROM agent_follow_ups WHERE id = ? AND profile_id = ?`)
      .get(followUpId, profileId) as Record<string, unknown>;
    resolved = mapFollowUpRow(refreshed);
  });
  txn();
  return resolved;
}

// --- Purchased Grocery Receipts vs. Confirmed Available Groceries (Strictly Separate from Consumed Meals) ---

export function saveGroceryReceipt(
  db: Database.Database,
  profileId: string,
  input: {
    receiptLabel: string;
    receiptDate: string;
    imageSha256?: string | null;
    items: Array<{ rawName: string; quantityNote?: string }>;
  }
): GroceryReceipt {
  const id = `rcpt_${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  const savedItems: GroceryReceiptItem[] = [];

  const txn = db.transaction(() => {
    assertProfileExists(db, profileId);
    db.prepare(
      `INSERT INTO grocery_receipts (id, profile_id, receipt_label, receipt_date, image_sha256, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      profileId,
      input.receiptLabel.trim() || 'Grocery receipt',
      input.receiptDate,
      input.imageSha256 ?? null,
      nowIso
    );

    const insertItem = db.prepare(
      `INSERT INTO grocery_receipt_items (
        id, receipt_id, profile_id, raw_name, normalized_name, canonical_key, quantity_note
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    for (const rawItem of input.items) {
      const rawName = rawItem.rawName.trim();
      if (!rawName) continue;
      const canon = canonicalizeFoodItem(rawName);
      const itemId = `ritem_${crypto.randomUUID().slice(0, 10)}`;
      insertItem.run(
        itemId,
        id,
        profileId,
        rawName,
        canon.normalizedName,
        canon.canonicalKey,
        (rawItem.quantityNote ?? '').trim()
      );
      savedItems.push({
        id: itemId,
        receiptId: id,
        rawName,
        normalizedName: canon.normalizedName,
        canonicalKey: canon.canonicalKey,
        quantityNote: (rawItem.quantityNote ?? '').trim(),
      });
    }
  });
  txn();

  return {
    id,
    profileId,
    receiptLabel: input.receiptLabel.trim() || 'Grocery receipt',
    receiptDate: input.receiptDate,
    uploadedAt: nowIso,
    items: savedItems,
  };
}

export function listGroceryReceipts(
  db: Database.Database,
  profileId: string,
  limit = 20
): GroceryReceipt[] {
  const receiptRows = db
    .prepare(
      `SELECT * FROM grocery_receipts WHERE profile_id = ? ORDER BY uploaded_at DESC LIMIT ?`
    )
    .all(profileId, limit) as Array<Record<string, unknown>>;

  const itemRows = db
    .prepare(`SELECT * FROM grocery_receipt_items WHERE profile_id = ?`)
    .all(profileId) as Array<Record<string, unknown>>;

  const itemsByReceipt = new Map<string, GroceryReceiptItem[]>();
  for (const r of itemRows) {
    const rid = String(r.receipt_id);
    const list = itemsByReceipt.get(rid) ?? [];
    list.push({
      id: String(r.id),
      receiptId: rid,
      rawName: String(r.raw_name),
      normalizedName: String(r.normalized_name),
      canonicalKey: String(r.canonical_key),
      quantityNote: String(r.quantity_note ?? ''),
    });
    itemsByReceipt.set(rid, list);
  }

  return receiptRows.map((r) => ({
    id: String(r.id),
    profileId: String(r.profile_id),
    receiptLabel: String(r.receipt_label),
    receiptDate: String(r.receipt_date),
    uploadedAt: String(r.uploaded_at),
    items: itemsByReceipt.get(String(r.id)) ?? [],
  }));
}

function mapAvailableGroceryRow(r: Record<string, unknown>): AvailableGroceryItem {
  return {
    id: String(r.id),
    profileId: String(r.profile_id),
    displayName: String(r.display_name),
    canonicalKey: String(r.canonical_key),
    status: (['available', 'used_up', 'removed'].includes(String(r.status))
      ? String(r.status)
      : 'available') as GroceryAvailabilityStatus,
    sourceReceiptItemIds: parseStringArrayJson(r.source_receipt_item_ids_json),
    confirmedAt: String(r.confirmed_at),
    updatedAt: String(r.updated_at),
  };
}

export function listAvailableGroceries(
  db: Database.Database,
  profileId: string
): AvailableGroceryItem[] {
  const rows = db
    .prepare(
      `SELECT * FROM available_groceries
       WHERE profile_id = ? AND status = 'available'
       ORDER BY updated_at DESC`
    )
    .all(profileId) as Array<Record<string, unknown>>;
  return rows.map(mapAvailableGroceryRow);
}

export function confirmAvailableGroceries(
  db: Database.Database,
  profileId: string,
  items: Array<{
    displayName: string;
    sourceReceiptItemIds?: string[];
  }>
): AvailableGroceryItem[] {
  const nowIso = new Date().toISOString();
  const dedupedByCanon = new Map<
    string,
    { displayName: string; canonicalKey: string; receiptIds: Set<string> }
  >();

  for (const item of items) {
    const clean = item.displayName.trim();
    if (!clean) continue;
    const canon = canonicalizeFoodItem(clean);
    const existing = dedupedByCanon.get(canon.canonicalKey);
    if (!existing) {
      dedupedByCanon.set(canon.canonicalKey, {
        displayName: clean,
        canonicalKey: canon.canonicalKey,
        receiptIds: new Set(item.sourceReceiptItemIds ?? []),
      });
    } else {
      for (const rid of item.sourceReceiptItemIds ?? []) {
        existing.receiptIds.add(rid);
      }
    }
  }

  const txn = db.transaction(() => {
    assertProfileExists(db, profileId);
    const upsert = db.prepare(
      `INSERT INTO available_groceries (
        id, profile_id, display_name, canonical_key, status,
        source_receipt_item_ids_json, confirmed_at, updated_at
      ) VALUES (?, ?, ?, ?, 'available', ?, ?, ?)
      ON CONFLICT(profile_id, canonical_key) DO UPDATE SET
        display_name = excluded.display_name,
        status = 'available',
        source_receipt_item_ids_json = excluded.source_receipt_item_ids_json,
        updated_at = excluded.updated_at`
    );

    for (const entry of dedupedByCanon.values()) {
      upsert.run(
        `groc_${crypto.randomUUID().slice(0, 10)}`,
        profileId,
        entry.displayName,
        entry.canonicalKey,
        JSON.stringify(Array.from(entry.receiptIds)),
        nowIso,
        nowIso
      );
    }
  });
  txn();

  return listAvailableGroceries(db, profileId);
}

export function updateAvailableGroceryStatus(
  db: Database.Database,
  profileId: string,
  groceryId: string,
  updates: { displayName?: string; status?: GroceryAvailabilityStatus }
): void {
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(`SELECT * FROM available_groceries WHERE id = ? AND profile_id = ?`)
    .get(groceryId, profileId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new AgentValidationError('Grocery item not found.', 404);
  }
  const nextName = (updates.displayName ?? String(row.display_name)).trim();
  const nextStatus = updates.status ?? (String(row.status) as GroceryAvailabilityStatus);
  if (!nextName) {
    throw new AgentValidationError('Grocery name cannot be empty.');
  }
  db.prepare(
    `UPDATE available_groceries
     SET display_name = ?, status = ?, updated_at = ?
     WHERE id = ? AND profile_id = ?`
  ).run(nextName, nextStatus, nowIso, groceryId, profileId);
}

// --- Interaction & Image Extraction Caches ---

export function getCachedInteractionResult(
  db: Database.Database,
  profileId: string,
  cacheKey: string
): InteractionAnalysisResult | null {
  const row = db
    .prepare(
      `SELECT result_json, expires_at FROM interaction_cache
       WHERE cache_key = ? AND profile_id = ?`
    )
    .get(cacheKey, profileId) as { result_json: string; expires_at: string } | undefined;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare(`DELETE FROM interaction_cache WHERE cache_key = ?`).run(cacheKey);
    return null;
  }
  try {
    return JSON.parse(row.result_json) as InteractionAnalysisResult;
  } catch {
    return null;
  }
}

export function setCachedInteractionResult(
  db: Database.Database,
  profileId: string,
  cacheKey: string,
  sourceVersion: string,
  result: InteractionAnalysisResult
): void {
  const cfg = getAgentConfig();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + cfg.interactionCacheTtlMs).toISOString();
  db.prepare(
    `INSERT OR REPLACE INTO interaction_cache (
      cache_key, profile_id, result_json, source_version, created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(cacheKey, profileId, JSON.stringify(result), sourceVersion, now.toISOString(), expiresAt);
}

export function getCachedImageExtraction<T>(
  db: Database.Database,
  kind: 'meal_photo' | 'grocery_receipt',
  imageSha256: string
): T | null {
  const cacheKey = `${kind}:${imageSha256}`;
  const row = db
    .prepare(`SELECT result_json FROM image_extraction_cache WHERE cache_key = ?`)
    .get(cacheKey) as { result_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.result_json) as T;
  } catch {
    return null;
  }
}

export function setCachedImageExtraction(
  db: Database.Database,
  kind: 'meal_photo' | 'grocery_receipt',
  imageSha256: string,
  payload: unknown
): void {
  const cacheKey = `${kind}:${imageSha256}`;
  db.prepare(
    `INSERT OR REPLACE INTO image_extraction_cache (cache_key, kind, result_json, created_at)
     VALUES (?, ?, ?, ?)`
  ).run(cacheKey, kind, JSON.stringify(payload), new Date().toISOString());
}

// --- Per-Workflow Token & Estimated Cost Ledger ---

export function logLlmUsage(
  db: Database.Database,
  input: {
    workflowName: string;
    profileId?: string | null;
    runId?: string | null;
    model: string;
    executionMode: LlmExecutionType;
    inputTokens?: number;
    outputTokens?: number;
    thoughtTokens?: number;
    cachedTokens?: number;
    totalTokens?: number;
    toolRounds?: number;
    latencyMs?: number;
  }
): void {
  const inputTokens = Math.max(0, input.inputTokens ?? 0);
  const outputTokens = Math.max(0, input.outputTokens ?? 0);
  const thoughtTokens = Math.max(0, input.thoughtTokens ?? 0);
  const cachedTokens = Math.max(0, input.cachedTokens ?? 0);
  const totalTokens = Math.max(
    input.totalTokens ?? 0,
    inputTokens + outputTokens + thoughtTokens
  );
  const costUsd =
    input.executionMode === 'live'
      ? estimateCostUsd({ inputTokens, outputTokens, thoughtTokens, cachedTokens })
      : 0;

  db.prepare(
    `INSERT INTO llm_usage_logs (
      id, workflow_name, profile_id, run_id, model, execution_mode,
      input_tokens, output_tokens, thought_tokens, cached_tokens, total_tokens,
      estimated_cost_usd, tool_rounds, latency_ms, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `use_${crypto.randomUUID().slice(0, 12)}`,
    input.workflowName,
    input.profileId ?? null,
    input.runId ?? null,
    input.model,
    input.executionMode,
    inputTokens,
    outputTokens,
    thoughtTokens,
    cachedTokens,
    totalTokens,
    costUsd,
    input.toolRounds ?? 0,
    Math.max(0, Math.round(input.latencyMs ?? 0)),
    new Date().toISOString()
  );
}

export function getLlmUsageSummary(db: Database.Database): LlmUsageSummaryRow[] {
  const rows = db
    .prepare(
      `SELECT
        workflow_name,
        execution_mode,
        COUNT(*) AS calls,
        SUM(input_tokens) AS input_tokens,
        SUM(output_tokens) AS output_tokens,
        SUM(thought_tokens) AS thought_tokens,
        SUM(cached_tokens) AS cached_tokens,
        SUM(total_tokens) AS total_tokens,
        SUM(estimated_cost_usd) AS estimated_cost_usd,
        AVG(latency_ms) AS avg_latency_ms
      FROM llm_usage_logs
      GROUP BY workflow_name, execution_mode
      ORDER BY estimated_cost_usd DESC, total_tokens DESC`
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    workflowName: String(r.workflow_name),
    executionMode: String(r.execution_mode) as LlmExecutionType,
    calls: Number(r.calls ?? 0),
    inputTokens: Number(r.input_tokens ?? 0),
    outputTokens: Number(r.output_tokens ?? 0),
    thoughtTokens: Number(r.thought_tokens ?? 0),
    cachedTokens: Number(r.cached_tokens ?? 0),
    totalTokens: Number(r.total_tokens ?? 0),
    estimatedCostUsd: Number(Number(r.estimated_cost_usd ?? 0).toFixed(6)),
    avgLatencyMs: Math.round(Number(r.avg_latency_ms ?? 0)),
  }));
}
