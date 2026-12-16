export type MedicationProvenance = 'imported_pharmacy' | 'patient_entered';

export type AiExecutionMode = 'live' | 'demo';

export type LlmExecutionType = 'live' | 'demo_fixture' | 'cache_hit' | 'deterministic_only';

export type AllergySeverity = 'mild' | 'moderate' | 'severe' | 'unspecified';

export type AllergyProvenance = 'pharmacy_record' | 'patient_confirmed';

export interface PatientAllergy {
  id: string;
  substance: string;
  reaction: string;
  severity: AllergySeverity;
  provenance: AllergyProvenance;
  recordedAt: string;
}

export type MemoryProvenance =
  | 'pharmacy_record'
  | 'template_default'
  | 'patient_confirmed'
  | 'inferred_pattern';

export type MemoryStatus = 'unconfirmed' | 'confirmed' | 'dismissed' | 'stale';

export type MemoryConfirmationMode = 'explicit_manual' | 'confirmed_from_inference' | null;

export type MemoryCategory =
  | 'meal_time'
  | 'recurring_food'
  | 'medication_timing'
  | 'preference'
  | 'observation';

export interface SupportingRecordRef {
  table: string;
  id: string;
  date: string;
}

export interface PatientMemory {
  id: string;
  profileId: string;
  category: MemoryCategory;
  memoryKey: string;
  summaryText: string;
  structuredValue: Record<string, unknown>;
  sourceType: MemoryProvenance;
  status: MemoryStatus;
  confirmationMode: MemoryConfirmationMode;
  supportingRecords: SupportingRecordRef[];
  relevantDates: string[];
  confidenceCount: number;
  dismissedCount: number;
  dismissedAt: string | null;
  cooldownUntil: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AgentFollowUpSurface = 'home' | 'interaction_check' | 'diary' | 'pharmacy_draft';

export type AgentFollowUpType =
  | 'habit_confirm'
  | 'timing_tip'
  | 'missing_info'
  | 'pharmacist_draft'
  | 'reminder_suggestion';

export type AgentFollowUpStatus = 'pending' | 'confirmed' | 'dismissed' | 'superseded';

export interface AgentFollowUp {
  id: string;
  profileId: string;
  surface: AgentFollowUpSurface;
  followUpType: AgentFollowUpType;
  title: string;
  body: string;
  payload: Record<string, unknown>;
  memoryId: string | null;
  dedupeKey: string;
  status: AgentFollowUpStatus;
  dismissedAt: string | null;
  cooldownUntil: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack';

export interface ConfirmedMeal {
  id: string;
  profileId: string;
  sourceCheckId: string | null;
  sourceRecipeId: string | null;
  mealLabel: string;
  confirmedIngredients: string[];
  canonicalIngredients: string[];
  mealSlot: MealSlot;
  eatenDate: string; // YYYY-MM-DD local date when actually eaten
  eatenTime: string; // HH:MM local time when actually eaten
  uploadedAt: string | null; // ISO timestamp when photo was uploaded (distinct from eaten time)
  confirmedAt: string; // ISO timestamp when user confirmed "Mark as eaten"
  notes: string;
}

export interface GroceryReceiptItem {
  id: string;
  receiptId: string;
  rawName: string;
  normalizedName: string;
  canonicalKey: string;
  quantityNote: string;
}

export interface GroceryReceipt {
  id: string;
  profileId: string;
  receiptLabel: string;
  receiptDate: string; // YYYY-MM-DD
  uploadedAt: string;
  items: GroceryReceiptItem[];
}

export type GroceryAvailabilityStatus = 'available' | 'used_up' | 'removed';

export interface AvailableGroceryItem {
  id: string;
  profileId: string;
  displayName: string;
  canonicalKey: string;
  status: GroceryAvailabilityStatus;
  sourceReceiptItemIds: string[];
  confirmedAt: string;
  updatedAt: string;
}

export interface RecipeIdea {
  id: string;
  title: string;
  description: string;
  mealType: MealSlot;
  prepMinutes: number;
  ingredientsFromPantry: string[];
  pantryStaples: string[];
  allIngredients: string[];
  steps: string[];
  screeningOutcome: CheckerOutcome;
  screeningNotes: InteractionFinding[];
  screeningSummary: string;
  excludedConflictReason?: string;
}

export interface MealIdeasResponse {
  recipes: RecipeIdea[];
  missingDietaryQuestion: string | null;
  suggestedPreferenceOptions: string[];
  usedAvailableGroceries: string[];
  excludedRecipeCount: number;
  executionMode: LlmExecutionType;
}

export type CheckerOutcome =
  | 'avoid'
  | 'space_apart'
  | 'keep_steady'
  | 'conflicting_sources'
  | 'no_known_conflict'
  | 'not_enough_evidence';

export type InteractionIconCategory =
  | 'avoid-grapefruit'
  | 'avoid-alcohol'
  | 'avoid-dairy'
  | 'avoid-potassium-salt'
  | 'avoid-caffeine'
  | 'avoid-medicine'
  | 'avoid-herbal'
  | 'space-caffeine'
  | 'space-dairy-calcium'
  | 'space-probiotics-2h'
  | 'space-apart-general'
  | 'empty-stomach'
  | 'take-with-food'
  | 'consistent-vitamin-k'
  | 'keep-steady-general'
  | 'neutral-no-conflict'
  | 'neutral-conflicting'
  | 'neutral-unknown';

export type DoseStatus = 'not_recorded' | 'taken' | 'missed' | 'taken_late';
export type DoseLogSource = 'reminder' | 'manual';
export type ReminderEventType = 'snoozed' | 'dismissed' | 'marked_taken';

export type SymptomSeverity = 'Mild' | 'Moderate' | 'Severe';
export type SymptomImpact = 'Not at all' | 'A little' | 'Quite a bit' | 'A lot';
export type SymptomOngoing = 'Yes' | 'No' | 'Comes and goes';

export type PharmacistMessageStatus = 'awaiting_review' | 'answered';

export interface PatientProfile {
  id: string;
  name: string;
  age: number | null;
  routineSummary: string;
  diagnoses: string[];
  allergies: PatientAllergy[];
  dietaryPreferences: string[];
  conditionSummary: string;
  isDefaultDemo: boolean;
  pharmacyName: string;
  pharmacyPhone: string;
  breakfastTime: string;
  lunchTime: string;
  dinnerTime: string;
  bedtime: string;
  habitsNotes: string;
  routineSavedByPatientAt: string | null;
  remindersEnabled: boolean;
  createdAt: string;
  medicationCount?: number;
}

export interface Medication {
  id: string;
  profileId: string;
  name: string;
  genericName: string;
  strength: string;
  directions: string;
  recordedPurpose: string;
  scheduledTimes: string[]; // HH:MM 24-hour times from pharmacy record or patient entry
  timingNotes: string;
  provenance: MedicationProvenance;
  reminderEnabled: boolean;
  createdAt: string;
}

export interface ScheduleSlotFlag {
  kind: 'needs_timing_info' | 'flagged_for_pharmacist';
  label: string;
  explanation: string;
}

export interface ScheduleSlot {
  slotKey: string; // `${medicationId}@${scheduledTime}`
  medicationId: string;
  medicationName: string;
  strength: string;
  scheduledTime: string; // 'HH:MM' or '' if missing timing
  directions: string;
  timingNotes: string;
  provenance: MedicationProvenance;
  reminderEnabled: boolean;
  flags: ScheduleSlotFlag[];
}

export interface ReminderEvent {
  id: string;
  profileId: string;
  clientEventKey: string;
  medicationId: string;
  scheduledDate: string; // YYYY-MM-DD (local date)
  scheduledTime: string; // HH:MM
  eventType: ReminderEventType;
  occurredAt: string; // ISO string or local timestamp
  snoozeUntil: string | null;
}

export interface DoseLog {
  id: string;
  profileId: string;
  medicationId: string;
  scheduledDate: string; // YYYY-MM-DD (local date)
  scheduledTime: string; // HH:MM
  status: DoseStatus;
  source: DoseLogSource;
  takenAt: string | null; // HH:MM local time confirmed by patient
  reason: string;
  note: string;
  updatedAt: string;
}

export interface SymptomEntry {
  id: string;
  profileId: string;
  logDate: string; // YYYY-MM-DD (local date)
  description: string;
  onsetTime: string; // e.g., '09:30' or 'Not sure'
  severity: SymptomSeverity;
  dailyImpact: SymptomImpact;
  ongoing: SymptomOngoing;
  createdAt: string;
}

export interface DiaryNote {
  id: string;
  profileId: string;
  logDate: string; // YYYY-MM-DD (local date)
  content: string;
  loggedTime: string; // HH:MM local time or ''
  createdAt: string;
}

export interface SourceCitation {
  title: string;
  url: string;
  publisher: string;
  excerpt: string;
  section?: string;
  verified: boolean;
}

export interface InteractionFinding {
  id: string;
  itemA: string;
  itemB: string;
  groupedItems?: string[];
  outcome: CheckerOutcome;
  iconCategory?: InteractionIconCategory;
  headline: string;
  action: string;
  whenToTakeIt: string;
  shortReason: string;
  certaintyNote: string;
  conflictingExcerpts?: {
    sourceA: string;
    excerptA: string;
    sourceB: string;
    excerptB: string;
  } | null;
  sources: SourceCitation[];
}

export interface PairwiseMatrixCell {
  itemA: string;
  itemB: string;
  outcome: CheckerOutcome;
  shortLabel: string;
}

export interface InteractionAnalysisResult {
  overallOutcome: CheckerOutcome;
  summaryHeadline: string;
  summaryAction: string;
  checkedItems: string[];
  unrecognizedItems?: string[];
  incompleteChecks?: string[];
  profileContextNotes?: string[];
  clarificationQuestion?: string | null;
  findings: InteractionFinding[];
  pairwiseMatrix: PairwiseMatrixCell[];
  evidenceNotice: string;
  cacheHit?: boolean;
  executionMode?: LlmExecutionType;
}

export interface CheckRecord {
  id: string;
  profileId: string;
  checkDate: string; // YYYY-MM-DD (local date)
  createdAt: string;
  queryItems: string[];
  overallOutcome: CheckerOutcome;
  summaryHeadline: string;
  summaryAction: string;
  resultJson: InteractionAnalysisResult;
}

export interface ConsultationNote {
  id: string;
  profileId: string;
  noteDate: string;
  pharmacistName: string;
  pharmacyName: string;
  title: string;
  summary: string;
  fullText: string;
}

export interface PharmacistMessage {
  id: string;
  profileId: string;
  subject: string;
  body: string;
  attachedSummary: string | null;
  status: PharmacistMessageStatus;
  createdAt: string;
  repliedAt: string | null;
  replyBody: string | null;
  replyPharmacistName: string | null;
}

export interface PharmacyAppointment {
  id: string;
  profileId: string;
  appointmentType: string;
  requestedDate: string;
  requestedTime: string;
  notes: string;
  status: 'Confirmed (demo)';
  createdAt: string;
}

export interface DiarySummaryResponse {
  periodLabel: string;
  startDate: string;
  endDate: string;
  symptomCount: number;
  confirmedDoseTaking: {
    taken: number;
    takenLate: number;
    missed: number;
    notRecorded: number;
    reasons: Array<{ reason: string; count: number }>;
  };
  reminderActivity: {
    markedTakenDirectly: number;
    snoozedDoses: number;
    totalSnoozes: number;
    dismissedTotal: number;
    dismissedRemainingNotRecorded: number;
    dismissedLaterLoggedTaken: number;
    dismissedLaterLoggedMissed: number;
  };
  draftText: string;
}

export interface ConditionEducationQa {
  question: string;
  answer: string;
  sourceLabel: string;
  sourceUrl: string;
}

export interface ConditionEducationInfo {
  conditionName: string;
  diagnosisSourceLabel: string;
  briefExplanation: string;
  sourceLabel: string;
  sourceUrl: string;
  learnMoreQas: ConditionEducationQa[];
  personalInstructions: Array<{
    source: string;
    text: string;
  }>;
}

export interface LlmUsageSummaryRow {
  workflowName: string;
  executionMode: LlmExecutionType;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  avgLatencyMs: number;
}

export interface ProfileBundle {
  profile: PatientProfile;
  medications: Medication[];
  schedule: ScheduleSlot[];
  symptoms: SymptomEntry[];
  diaryNotes: DiaryNote[];
  doseLogs: DoseLog[];
  reminderEvents: ReminderEvent[];
  checks: CheckRecord[];
  notes: ConsultationNote[];
  messages: PharmacistMessage[];
  appointments: PharmacyAppointment[];
  confirmedMeals: ConfirmedMeal[];
  memories: PatientMemory[];
  followUps: AgentFollowUp[];
  groceryReceipts: GroceryReceipt[];
  availableGroceries: AvailableGroceryItem[];
  aiMode: AiExecutionMode;
}

export interface PhotoExtractedItem {
  id: string;
  name: string;
  category: 'medicine' | 'supplement' | 'food';
  strengthOrAmount: string;
  needsReview: boolean;
  reviewReason: string;
  confirmed: boolean;
}
