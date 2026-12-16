import type {
  AgentFollowUp,
  AiExecutionMode,
  AllergyProvenance,
  AllergySeverity,
  AvailableGroceryItem,
  CheckRecord,
  ConfirmedMeal,
  DiaryNote,
  DiarySummaryResponse,
  DoseLog,
  DoseStatus,
  GroceryAvailabilityStatus,
  GroceryReceipt,
  InteractionAnalysisResult,
  LlmUsageSummaryRow,
  MealIdeasResponse,
  MealSlot,
  Medication,
  MemoryCategory,
  PatientAllergy,
  PatientMemory,
  PatientProfile,
  PharmacistMessage,
  PharmacyAppointment,
  PhotoExtractedItem,
  ProfileBundle,
  ReminderEvent,
  ReminderEventType,
  SymptomEntry,
  SymptomImpact,
  SymptomOngoing,
  SymptomSeverity,
} from '../../shared/types.ts';

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers ?? {}) },
    ...options,
  });
  const text = await res.text();
  let data: { error?: string; code?: string } | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as { error?: string; code?: string };
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`) as Error & {
      status?: number;
      code?: string;
    };
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }
  if (!data || typeof data !== 'object') {
    throw new Error('The server returned an unexpected response. Please try again.');
  }
  return data as T;
}

export const api = {
  getAiMode() {
    return requestJson<{ aiMode: AiExecutionMode }>('/api/settings/ai-mode');
  },

  setAiMode(aiMode: AiExecutionMode) {
    return requestJson<{ aiMode: AiExecutionMode }>('/api/settings/ai-mode', {
      method: 'PATCH',
      body: JSON.stringify({ aiMode }),
    });
  },

  getUsageSummary() {
    return requestJson<{ aiMode: AiExecutionMode; workflows: LlmUsageSummaryRow[] }>(
      '/api/agent/usage-summary'
    );
  },

  listProfiles() {
    return requestJson<{ profiles: PatientProfile[]; remainingTemplates: number }>(
      '/api/profiles'
    );
  },

  connectPharmacy(idempotencyKey: string) {
    return requestJson<ProfileBundle>('/api/profiles/connect-pharmacy', {
      method: 'POST',
      body: JSON.stringify({ idempotencyKey }),
    });
  },

  getProfileBundle(profileId: string) {
    return requestJson<ProfileBundle>(`/api/profiles/${encodeURIComponent(profileId)}`);
  },

  updatePreferences(
    profileId: string,
    payload: {
      breakfastTime?: string;
      lunchTime?: string;
      dinnerTime?: string;
      bedtime?: string;
      habitsNotes?: string;
    }
  ) {
    return requestJson<{ profile: PatientProfile; bundle?: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/preferences`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    );
  },

  updateDietaryPreferences(profileId: string, preferences: string[]) {
    return requestJson<{ dietaryPreferences: string[]; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/dietary-preferences`,
      { method: 'PUT', body: JSON.stringify({ preferences }) }
    );
  },

  // --- Structured Allergies ---
  addAllergy(
    profileId: string,
    payload: {
      substance: string;
      reaction?: string;
      severity?: AllergySeverity;
      provenance?: AllergyProvenance;
    }
  ) {
    return requestJson<{ allergy: PatientAllergy; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/allergies`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  updateAllergy(
    profileId: string,
    allergyId: string,
    payload: {
      substance?: string;
      reaction?: string;
      severity?: AllergySeverity;
    }
  ) {
    return requestJson<{ allergy: PatientAllergy; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/allergies/${encodeURIComponent(allergyId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    );
  },

  deleteAllergy(profileId: string, allergyId: string) {
    return requestJson<{ bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/allergies/${encodeURIComponent(allergyId)}`,
      { method: 'DELETE' }
    );
  },

  // --- Confirmed Meals (Explicit actual consumption) ---
  addConfirmedMeal(
    profileId: string,
    payload: {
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
  ) {
    return requestJson<{ meal: ConfirmedMeal; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/confirmed-meals`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  deleteConfirmedMeal(profileId: string, mealId: string) {
    return requestJson<{ bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/confirmed-meals/${encodeURIComponent(mealId)}`,
      { method: 'DELETE' }
    );
  },

  // --- Traceable Patient Memories ---
  addManualMemory(
    profileId: string,
    payload: { summaryText: string; category?: MemoryCategory; time?: string }
  ) {
    return requestJson<{ memory: PatientMemory; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/memories`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  updateMemory(
    profileId: string,
    memoryId: string,
    payload: {
      action: 'confirm' | 'dismiss';
      summaryText?: string;
      time?: string;
      note?: string;
    }
  ) {
    return requestJson<{ memory: PatientMemory; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/memories/${encodeURIComponent(memoryId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    );
  },

  deleteMemory(profileId: string, memoryId: string) {
    return requestJson<{ bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/memories/${encodeURIComponent(memoryId)}`,
      { method: 'DELETE' }
    );
  },

  // --- Agent Follow-Ups & Unsent Pharmacist Drafts ---
  resolveFollowUp(
    profileId: string,
    followUpId: string,
    payload: { action: 'confirm' | 'dismiss'; editedTime?: string; editedSummary?: string }
  ) {
    return requestJson<{ followUp: AgentFollowUp; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/follow-ups/${encodeURIComponent(
        followUpId
      )}/resolve`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  sendDraftFollowUp(
    profileId: string,
    followUpId: string,
    payload: { subject: string; body: string }
  ) {
    return requestJson<{ message: PharmacistMessage; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/follow-ups/${encodeURIComponent(
        followUpId
      )}/send-draft`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  setAllReminders(profileId: string, enabled: boolean) {
    return requestJson<{
      remindersEnabled: boolean;
      enabledDoseCount: number;
      bundle: ProfileBundle;
    }>(`/api/profiles/${encodeURIComponent(profileId)}/reminders/set-all`, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
  },

  addMedication(
    profileId: string,
    payload: {
      name: string;
      genericName?: string;
      strength?: string;
      directions?: string;
      recordedPurpose?: string;
      scheduledTimes?: string[];
      timingNotes?: string;
    }
  ) {
    return requestJson<{ medication: Medication; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/medications`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  updateMedication(
    profileId: string,
    medId: string,
    payload: {
      name?: string;
      strength?: string;
      directions?: string;
      recordedPurpose?: string;
      scheduledTimes?: string[];
      timingNotes?: string;
      reminderEnabled?: boolean;
    }
  ) {
    return requestJson<{ medication: Medication; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/medications/${encodeURIComponent(medId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    );
  },

  deleteMedication(profileId: string, medId: string) {
    return requestJson<{ bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/medications/${encodeURIComponent(medId)}`,
      { method: 'DELETE' }
    );
  },

  getMedicationImage(name: string, strength = '') {
    const params = new URLSearchParams({ name, strength });
    return requestJson<{
      imageUrl: string | null;
      dailymedUrl: string | null;
      labelTitle: string | null;
      source: string | null;
    }>(`/api/medications/image?${params.toString()}`);
  },

  recordReminderEvent(
    profileId: string,
    payload: {
      clientEventKey: string;
      medicationId: string;
      scheduledDate: string;
      scheduledTime: string;
      eventType: ReminderEventType;
      occurredAt: string;
      takenAt?: string | null;
      snoozeUntil?: string | null;
      clientToday: string;
    }
  ) {
    return requestJson<{
      event: ReminderEvent;
      doseLog: DoseLog;
      deduplicated: boolean;
      bundle: ProfileBundle;
    }>(`/api/profiles/${encodeURIComponent(profileId)}/reminder-events`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  upsertDoseLog(
    profileId: string,
    payload: {
      medicationId: string;
      scheduledDate: string;
      scheduledTime: string;
      status: DoseStatus;
      takenAt?: string | null;
      reason?: string;
      note?: string;
      clientToday: string;
    }
  ) {
    return requestJson<{ doseLog: DoseLog; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/dose-logs`,
      { method: 'PUT', body: JSON.stringify(payload) }
    );
  },

  addSymptom(
    profileId: string,
    payload: {
      logDate: string;
      description: string;
      onsetTime: string;
      severity: SymptomSeverity;
      dailyImpact: SymptomImpact;
      ongoing: SymptomOngoing;
      clientToday: string;
    }
  ) {
    return requestJson<{ symptom: SymptomEntry; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/symptoms`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  deleteSymptom(profileId: string, symptomId: string) {
    return requestJson<{ bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/symptoms/${encodeURIComponent(symptomId)}`,
      { method: 'DELETE' }
    );
  },

  addDiaryNote(
    profileId: string,
    payload: {
      logDate: string;
      content: string;
      loggedTime?: string;
      clientToday: string;
    }
  ) {
    return requestJson<{ diaryNote: DiaryNote; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/diary-notes`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  deleteDiaryNote(profileId: string, noteId: string) {
    return requestJson<{ bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/diary-notes/${encodeURIComponent(noteId)}`,
      { method: 'DELETE' }
    );
  },

  summarizeDiary(payload: {
    profileId: string;
    periodLabel: string;
    startDate: string;
    endDate: string;
  }) {
    return requestJson<DiarySummaryResponse>('/api/diary/summarize', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  parseQuickCheck(rawInput: string | string[]) {
    return requestJson<{
      items: string[];
      unrecognizedItems: string[];
      incompleteNotes: string[];
    }>('/api/interactions/parse', {
      method: 'POST',
      body: JSON.stringify({ rawInput }),
    });
  },

  analyzeInteractions(payload: {
    profileId: string;
    queryItems: string[];
    unrecognizedItems?: string[];
    incompleteChecks?: string[];
    checkDate: string;
  }) {
    return requestJson<{
      check: CheckRecord;
      result: InteractionAnalysisResult;
      bundle: ProfileBundle;
    }>('/api/interactions/analyze', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  extractPhotoItems(payload: { imageBase64: string; mimeType: string; profileId?: string }) {
    return requestJson<{
      items: PhotoExtractedItem[];
      note: string;
      cacheHit?: boolean;
    }>('/api/scan/extract', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // --- Grocery Receipts & Meal Ideas ---
  extractGroceryReceipts(
    profileId: string,
    payload: {
      receipts: Array<{ imageBase64: string; mimeType: string; receiptLabel?: string }>;
      receiptDate?: string;
    }
  ) {
    return requestJson<{
      receipts: Array<{ receipt: GroceryReceipt; note: string; cacheHit: boolean }>;
      bundle: ProfileBundle;
    }>(`/api/profiles/${encodeURIComponent(profileId)}/grocery-receipts/extract`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  confirmAvailableGroceries(
    profileId: string,
    items: Array<{ displayName: string; sourceReceiptItemIds?: string[] }>
  ) {
    return requestJson<{ availableGroceries: AvailableGroceryItem[]; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/available-groceries/confirm`,
      { method: 'POST', body: JSON.stringify({ items }) }
    );
  },

  updateAvailableGrocery(
    profileId: string,
    groceryId: string,
    payload: { displayName?: string; status?: GroceryAvailabilityStatus }
  ) {
    return requestJson<{ bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/available-groceries/${encodeURIComponent(
        groceryId
      )}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    );
  },

  generateMealIdeas(profileId: string, mealType: MealSlot | 'any' = 'any') {
    return requestJson<MealIdeasResponse>(
      `/api/profiles/${encodeURIComponent(profileId)}/meal-ideas`,
      { method: 'POST', body: JSON.stringify({ mealType }) }
    );
  },

  sendPharmacistMessage(
    profileId: string,
    payload: {
      subject: string;
      body: string;
      attachedSummary?: string | null;
    }
  ) {
    return requestJson<{
      message: PharmacistMessage;
      confirmationTitle: string;
      bundle: ProfileBundle;
    }>(`/api/profiles/${encodeURIComponent(profileId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  simulatePharmacistReply(profileId: string, messageId: string) {
    return requestJson<{ message: PharmacistMessage; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/messages/${encodeURIComponent(
        messageId
      )}/simulate-reply`,
      { method: 'POST' }
    );
  },

  bookAppointment(
    profileId: string,
    payload: {
      appointmentType: string;
      requestedDate: string;
      requestedTime: string;
      notes?: string;
    }
  ) {
    return requestJson<{ appointment: PharmacyAppointment; bundle: ProfileBundle }>(
      `/api/profiles/${encodeURIComponent(profileId)}/appointments`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },
};
