import { ThinkingLevel } from '@google/genai';
import type {
  DiaryNote,
  DiarySummaryResponse,
  DoseLog,
  Medication,
  ReminderEvent,
  SymptomEntry,
} from '../shared/types.ts';
import { GEMINI_MODEL, getGeminiClient, withTransientRetry } from './gemini.ts';

/**
 * Deterministic scrubber ensuring follow-up summaries never contain causal diagnoses,
 * treatment-change advice, missed-dose inference from snoozes/dismissals, or "non-urgent" labels.
 */
export function scrubFollowUpSummaryText(text: string): string {
  return text
    .replace(/\bnon-?urgent\b/gi, 'recorded')
    .replace(/\bcaused by\b/gi, 'noted during the same period as')
    .replace(/\bdue to your\b/gi, 'noted alongside your')
    .replace(/\bstop taking\b/gi, 'ask your pharmacist about')
    .replace(/\bincrease your dose\b/gi, 'ask your pharmacist about your dose')
    .replace(/\bdecrease your dose\b/gi, 'ask your pharmacist about your dose')
    .replace(/\bswitch to\b/gi, 'ask your pharmacist about')
    .trim();
}

/**
 * Computes exact deterministic counts for Confirmed dose-taking SEPARATELY from Reminder activity.
 * Never infers a 'Missed' dose from snoozing or dismissing a reminder.
 * Preview reminders are never stored in reminderEvents and never enter this calculation.
 */
export function computeDiarySummaryStats(params: {
  periodLabel: string;
  startDate: string;
  endDate: string;
  medications: Medication[];
  symptoms: SymptomEntry[];
  doseLogs: DoseLog[];
  reminderEvents: ReminderEvent[];
}): Omit<DiarySummaryResponse, 'draftText'> {
  const { periodLabel, startDate, endDate, symptoms, doseLogs, reminderEvents } = params;

  const inRangeSymptoms = symptoms.filter(
    (s) => s.logDate >= startDate && s.logDate <= endDate
  );
  const inRangeDoses = doseLogs.filter(
    (d) => d.scheduledDate >= startDate && d.scheduledDate <= endDate
  );
  const inRangeEvents = reminderEvents.filter(
    (e) => e.scheduledDate >= startDate && e.scheduledDate <= endDate
  );

  // 1. Confirmed dose-taking (strictly from patient-confirmed dose_logs; NEVER inferred from snooze/dismiss)
  let taken = 0;
  let takenLate = 0;
  let missed = 0;
  let notRecorded = 0;
  const reasonMap = new Map<string, number>();

  for (const d of inRangeDoses) {
    if (d.status === 'taken') taken++;
    else if (d.status === 'taken_late') takenLate++;
    else if (d.status === 'missed') missed++;
    else notRecorded++;

    if (d.reason && d.reason.trim()) {
      const r = d.reason.trim();
      reasonMap.set(r, (reasonMap.get(r) ?? 0) + 1);
    }
  }

  // 2. Reminder activity (kept strictly separate from confirmed dose-taking)
  const doseByKey = new Map<string, DoseLog>();
  for (const d of inRangeDoses) {
    doseByKey.set(`${d.medicationId}|${d.scheduledDate}|${d.scheduledTime}`, d);
  }

  const eventsBySlot = new Map<string, ReminderEvent[]>();
  for (const ev of inRangeEvents) {
    const key = `${ev.medicationId}|${ev.scheduledDate}|${ev.scheduledTime}`;
    const list = eventsBySlot.get(key) ?? [];
    list.push(ev);
    eventsBySlot.set(key, list);
  }

  let markedTakenDirectly = 0;
  let snoozedDoses = 0;
  let totalSnoozes = 0;
  let dismissedTotal = 0;
  let dismissedRemainingNotRecorded = 0;
  let dismissedLaterLoggedTaken = 0;
  let dismissedLaterLoggedMissed = 0;

  for (const [slotKey, events] of eventsBySlot.entries()) {
    const snoozes = events.filter((e) => e.eventType === 'snoozed');
    const dismissed = events.some((e) => e.eventType === 'dismissed');
    const markedFromReminder = events.some((e) => e.eventType === 'marked_taken');
    const linkedDose = doseByKey.get(slotKey);

    if (snoozes.length > 0) {
      snoozedDoses++;
      totalSnoozes += snoozes.length;
    }

    if (markedFromReminder && snoozes.length === 0) {
      markedTakenDirectly++;
    }

    if (dismissed) {
      dismissedTotal++;
      if (!linkedDose || linkedDose.status === 'not_recorded') {
        dismissedRemainingNotRecorded++;
      } else if (linkedDose.status === 'taken' || linkedDose.status === 'taken_late') {
        dismissedLaterLoggedTaken++;
      } else if (linkedDose.status === 'missed') {
        dismissedLaterLoggedMissed++;
      }
    }
  }

  return {
    periodLabel,
    startDate,
    endDate,
    symptomCount: inRangeSymptoms.length,
    confirmedDoseTaking: {
      taken,
      takenLate,
      missed,
      notRecorded,
      reasons: Array.from(reasonMap.entries()).map(([reason, count]) => ({ reason, count })),
    },
    reminderActivity: {
      markedTakenDirectly,
      snoozedDoses,
      totalSnoozes,
      dismissedTotal,
      dismissedRemainingNotRecorded,
      dismissedLaterLoggedTaken,
      dismissedLaterLoggedMissed,
    },
  };
}

export function buildDeterministicDraftText(
  stats: Omit<DiarySummaryResponse, 'draftText'>,
  symptoms: SymptomEntry[],
  diaryNotes: DiaryNote[] = []
): string {
  const { confirmedDoseTaking: c, reminderActivity: r } = stats;
  const lines: string[] = [];

  lines.push(`Health diary summary (${stats.periodLabel}: ${stats.startDate} to ${stats.endDate})`);
  lines.push('');

  lines.push('Symptoms logged');
  if (symptoms.length === 0) {
    lines.push('- No symptoms were recorded during this period.');
  } else {
    for (const s of symptoms) {
      lines.push(
        `- ${s.logDate} (${s.onsetTime}): ${s.description} (${s.severity}, daily impact: ${s.dailyImpact}, ongoing: ${s.ongoing}).`
      );
    }
  }
  lines.push('');

  lines.push('Notes logged');
  if (diaryNotes.length === 0) {
    lines.push('- No personal notes were recorded during this period.');
  } else {
    for (const n of diaryNotes) {
      const timePart = n.loggedTime ? ` (${n.loggedTime})` : '';
      lines.push(`- ${n.logDate}${timePart}: ${n.content}`);
    }
  }
  lines.push('');

  lines.push('Confirmed dose-taking');
  lines.push(
    `- Taken: ${c.taken} · Taken late: ${c.takenLate} · Missed: ${c.missed} · Not recorded: ${c.notRecorded}.`
  );
  if (c.reasons.length > 0) {
    lines.push(
      `- Notes on missed or late doses: ${c.reasons.map((x) => `${x.reason} (${x.count})`).join(', ')}.`
    );
  }
  lines.push('');

  lines.push('Reminder activity (separate from confirmed doses)');
  lines.push(
    `- Marked taken directly from reminder: ${r.markedTakenDirectly} · Snoozed doses: ${r.snoozedDoses} (${r.totalSnoozes} total snoozes) · Dismissed reminders: ${r.dismissedTotal}.`
  );
  if (r.dismissedTotal > 0) {
    lines.push(
      `- After dismissed reminders: ${r.dismissedRemainingNotRecorded} stayed not recorded, ${r.dismissedLaterLoggedTaken} were later logged as taken, and ${r.dismissedLaterLoggedMissed} were later logged as missed.`
    );
  }
  lines.push('');
  lines.push(
    'Note: This summary records what was logged and does not determine causes or recommend changing medicines.'
  );

  return scrubFollowUpSummaryText(lines.join('\n'));
}

export async function generateDiarySummary(params: {
  patientName: string;
  diagnoses?: string[];
  periodLabel: string;
  startDate: string;
  endDate: string;
  medications: Medication[];
  symptoms: SymptomEntry[];
  diaryNotes?: DiaryNote[];
  doseLogs: DoseLog[];
  reminderEvents: ReminderEvent[];
}): Promise<DiarySummaryResponse> {
  const stats = computeDiarySummaryStats(params);
  const inRangeSymptoms = params.symptoms.filter(
    (s) => s.logDate >= params.startDate && s.logDate <= params.endDate
  );
  const inRangeNotes = (params.diaryNotes ?? []).filter(
    (n) => n.logDate >= params.startDate && n.logDate <= params.endDate
  );

  const structuredPayload = {
    patientName: params.patientName,
    recordedConditions: params.diagnoses ?? [],
    period: {
      label: params.periodLabel,
      startDate: params.startDate,
      endDate: params.endDate,
    },
    activeMedicines: params.medications.map((m) => ({
      name: m.name,
      strength: m.strength,
      scheduledTimes: m.scheduledTimes,
    })),
    symptomsLogged: inRangeSymptoms.map((s) => ({
      date: s.logDate,
      onsetTime: s.onsetTime,
      description: s.description,
      severity: s.severity,
      dailyImpact: s.dailyImpact,
      ongoing: s.ongoing,
    })),
    diaryNotesLogged: inRangeNotes.map((n) => ({
      date: n.logDate,
      time: n.loggedTime || 'Not specified',
      note: n.content,
    })),
    confirmedDoseTaking: stats.confirmedDoseTaking,
    reminderActivity: stats.reminderActivity,
  };

  const ai = getGeminiClient();
  const response = await withTransientRetry(() =>
    ai.models.generateContent({
      model: GEMINI_MODEL,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction: `You write clear, calm, higher-level health diary summaries that are easy for both a patient and their pharmacist to scan in under 30 seconds (Grades 6–8 plain language, ~160–240 words).

SYNTHESIS RULES:
- DO NOT copy-paste raw logs line by line. Instead, synthesize recurring themes, timing habits, and notable events into a readable high-level overview.
- Use clean plain-text section headings (no markdown asterisks, hashes, or bold syntax — just clean headings and simple "-" bullets so it looks neat inside a plain-text editor and printout).
- Structure the summary into these clear sections:
  1. Overview (2–3 sentences summarizing the period's overall adherence, main routine themes, and whether symptoms were logged)
  2. Symptoms to discuss (briefly group/summarize logged symptoms with dates, severity, ongoing status, and any uncertain onset times like "Time not sure"; or state clearly if none were logged)
  3. Routine & note takeaways (2–4 concise bullets synthesizing patterns from the patient's notes — e.g., meal-time shifts, evening reminder habits, missed-dose contexts — rather than repeating every note verbatim)
  4. Confirmed dose-taking (exact counts for Taken, Taken late, Missed, and Not recorded, plus brief mention of recorded reasons)
  5. Reminder activity (separate from confirmed doses) (exact counts for taken from reminder, snoozed doses/total snoozes, and dismissed reminders with their logged outcomes)
  6. Topics to raise with your pharmacist (2–3 short, practical questions based only on what was logged)

STRICT CLINICAL SAFETY RULES:
1. Keep "Confirmed dose-taking" and "Reminder activity" strictly separate.
2. NEVER infer a missed dose from snoozing or dismissing a reminder.
3. Preserve all exact counts and uncertainty ("Time not sure", "Not recorded").
4. NEVER diagnose causes, NEVER say a symptom was caused by a medicine, NEVER infer diagnoses from medication names, NEVER recommend changing/stopping/adjusting medicines, and NEVER use the phrase "non-urgent".`,
      },
      contents: `Synthesize the following patient health diary data into a clear, higher-level summary for the patient and their pharmacist:\n\n${JSON.stringify(structuredPayload, null, 2)}`,
    })
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('The AI service returned an empty summary. Please try again.');
  }

  return {
    ...stats,
    draftText: scrubFollowUpSummaryText(rawText),
  };
}
