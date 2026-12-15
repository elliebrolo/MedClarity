import type {
  CheckRecord,
  DiaryNote,
  DiarySummaryResponse,
  DoseLog,
  DoseStatus,
  InteractionAnalysisResult,
  Medication,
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
    return requestJson<{ profile: PatientProfile }>(
      `/api/profiles/${encodeURIComponent(profileId)}/preferences`,
      { method: 'PATCH', body: JSON.stringify(payload) }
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

  analyzeInteractions(payload: {
    profileId: string;
    queryItems: string[];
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

  extractPhotoItems(payload: { imageBase64: string; mimeType: string }) {
    return requestJson<{ items: PhotoExtractedItem[]; note: string }>('/api/scan/extract', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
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
