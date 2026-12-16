export type MedicationProvenance = 'imported_pharmacy' | 'patient_entered';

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
  conditionSummary: string;
  isDefaultDemo: boolean;
  pharmacyName: string;
  pharmacyPhone: string;
  breakfastTime: string;
  lunchTime: string;
  dinnerTime: string;
  bedtime: string;
  habitsNotes: string;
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
  findings: InteractionFinding[];
  pairwiseMatrix: PairwiseMatrixCell[];
  evidenceNotice: string;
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
