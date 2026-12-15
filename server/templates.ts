import type {
  DoseLogSource,
  DoseStatus,
  MedicationProvenance,
  ReminderEventType,
  SymptomImpact,
  SymptomOngoing,
  SymptomSeverity,
} from '../shared/types.ts';

export interface TemplateMedication {
  code: string;
  name: string;
  genericName: string;
  strength: string;
  directions: string;
  recordedPurpose: string;
  scheduledTimes: string[];
  timingNotes: string;
  provenance: MedicationProvenance;
}

export interface TemplateNote {
  daysAgo: number;
  pharmacistName: string;
  title: string;
  summary: string;
  fullText: string;
}

export interface SyntheticPatientTemplate {
  readonly templateId: string;
  readonly name: string;
  readonly age: number;
  readonly routineSummary: string; // <= 15 words
  readonly diagnoses: readonly string[];
  readonly conditionSummary: string;
  readonly pharmacyName: string;
  readonly pharmacyPhone: string;
  readonly breakfastTime: string;
  readonly lunchTime: string;
  readonly dinnerTime: string;
  readonly bedtime: string;
  readonly habitsNotes: string;
  readonly medications: readonly TemplateMedication[];
  readonly consultationNote: TemplateNote;
}

export const JANE_DOE_PROFILE: SyntheticPatientTemplate = Object.freeze({
  templateId: 'default_jane_doe',
  name: 'Jane Doe',
  age: 68,
  routineSummary:
    'Morning thyroid pill, breakfast and dinner medicines, evening cholesterol pill, and calcium.',
  diagnoses: Object.freeze([
    'Hypothyroidism',
    'Type 2 diabetes',
    'High blood pressure',
    'Atrial fibrillation',
    'High cholesterol',
    'Low bone density (osteopenia)',
  ]),
  conditionSummary:
    'Hypothyroidism, type 2 diabetes, high blood pressure, atrial fibrillation, high cholesterol, and low bone density.',
  pharmacyName: 'Oakridge Community Pharmacy',
  pharmacyPhone: '(555) 234-8910',
  breakfastTime: '08:00',
  lunchTime: '12:00',
  dinnerTime: '18:00',
  bedtime: '21:00',
  habitsNotes: 'Drinks one cup of coffee at breakfast and enjoys leafy greens several times a week.',
  medications: Object.freeze([
    {
      code: 'levo',
      name: 'Levothyroxine',
      genericName: 'levothyroxine',
      strength: '50 mcg',
      directions: 'Take 1 tablet first thing in the morning with water on an empty stomach.',
      recordedPurpose:
        'Prescribed for hypothyroidism to replace thyroid hormone and keep your energy and metabolism steady.',
      scheduledTimes: ['07:00'],
      timingNotes: 'Wait 30 to 60 minutes before food or coffee, and 4 hours before calcium.',
      provenance: 'imported_pharmacy' as const,
    },
    {
      code: 'metformin',
      name: 'Metformin',
      genericName: 'metformin',
      strength: '500 mg',
      directions: 'Take 1 tablet twice daily with breakfast and dinner.',
      recordedPurpose:
        'Prescribed for type 2 diabetes to help lower and steady your blood sugar levels.',
      scheduledTimes: ['08:00', '18:00'],
      timingNotes: 'Take with meals to reduce stomach upset.',
      provenance: 'imported_pharmacy' as const,
    },
    {
      code: 'lisinopril',
      name: 'Lisinopril',
      genericName: 'lisinopril',
      strength: '10 mg',
      directions: 'Take 1 tablet once daily in the morning.',
      recordedPurpose:
        'Prescribed for high blood pressure to help relax your blood vessels and protect your heart and kidneys.',
      scheduledTimes: ['08:00'],
      timingNotes: 'Avoid potassium salt substitutes unless approved by your doctor.',
      provenance: 'imported_pharmacy' as const,
    },
    {
      code: 'calcium',
      name: 'Calcium Citrate + D3',
      genericName: 'calcium citrate',
      strength: '500 mg',
      directions: 'Take 1 tablet with lunch.',
      recordedPurpose:
        'Recommended for low bone density (osteopenia) to help keep your bones strong.',
      scheduledTimes: ['12:00'],
      timingNotes: 'Keep at least 4 hours away from levothyroxine.',
      provenance: 'imported_pharmacy' as const,
    },
    {
      code: 'warfarin',
      name: 'Warfarin',
      genericName: 'warfarin',
      strength: '5 mg',
      directions: 'Take 1 tablet once daily in the evening.',
      recordedPurpose:
        'Prescribed for atrial fibrillation to help prevent blood clots and reduce stroke risk.',
      scheduledTimes: ['18:00'],
      timingNotes: 'Keep your weekly intake of leafy green vegetables steady.',
      provenance: 'imported_pharmacy' as const,
    },
    {
      code: 'atorvastatin',
      name: 'Atorvastatin',
      genericName: 'atorvastatin',
      strength: '20 mg',
      directions: 'Take 1 tablet once daily at bedtime.',
      recordedPurpose:
        'Prescribed for high cholesterol to help lower LDL cholesterol and protect your heart.',
      scheduledTimes: ['21:00'],
      timingNotes: 'Avoid large amounts of grapefruit or grapefruit juice.',
      provenance: 'imported_pharmacy' as const,
    },
  ]),
  consultationNote: Object.freeze({
    daysAgo: 12,
    pharmacistName: 'Dr. Hannah Brooks, PharmD',
    title: 'Quarterly medication review and timing check',
    summary:
      'Reviewed levothyroxine spacing from breakfast and calcium, steady vitamin K intake with warfarin, and avoiding grapefruit with atorvastatin.',
    fullText:
      'Met with Jane Doe to review all six daily medications. Confirmed levothyroxine 50 mcg is taken at 7:00 am with plain water before breakfast at 8:00 am and calcium citrate + D3 is taken at 12:00 pm with lunch (at least 4 hours after levothyroxine). Reinforced keeping leafy greens consistent week-to-week for warfarin 5 mg and avoiding large amounts of grapefruit juice with atorvastatin 20 mg.',
  }),
});

export const JANE_DOE_EXTRA_CONSULTATION_NOTES: readonly TemplateNote[] = Object.freeze([
  {
    daysAgo: 3,
    pharmacistName: 'Dr. Hannah Brooks, PharmD',
    title: 'Follow-up on midday lightheadedness and food-drug spacing',
    summary:
      'Addressed mild post-lunch lightheadedness and food interaction questions for warfarin and atorvastatin; reinforced hydration, slow position changes, and existing dosing schedule.',
    fullText: [
      'Data:\nJane Doe presented to Oakridge Community Pharmacy following a brief episode of mild lightheadedness when standing up after lunch earlier in the week, noting it comes and goes with only a small effect on her day. She also asked about food interactions after recently checking spinach salad and grapefruit juice in her app. Current regimen confirmed unchanged: levothyroxine 50 mcg at 7:00 am, metformin 500 mg at 8:00 am and 6:00 pm with meals, lisinopril 10 mg at 8:00 am, calcium citrate + D3 500 mg at 12:00 pm with lunch, warfarin 5 mg at 6:00 pm, and atorvastatin 20 mg at 9:00 pm. She reported taking lisinopril 10 mg and metformin 500 mg consistently with breakfast, though breakfast occasionally runs slightly later, and noted missing midday calcium citrate + D3 on an errand day. She denied fainting, chest pain, shortness of breath, or falls.',
      'Assessment:\nMild intermittent lightheadedness when standing can occur alongside lisinopril 10 mg used for high blood pressure, particularly around meals or with quick position changes, though hydration and meal timing may also play a role. No urgent warning signs were reported, and no prescription changes are warranted. Her food-drug questions reflect proactive safe use of warfarin 5 mg (atrial fibrillation) and atorvastatin 20 mg (high cholesterol). Occasional missed midday calcium citrate + D3 500 mg doses (low bone density) appear related to being away from home at lunchtime rather than intolerance.',
      'Plan:\n1. Counselling provided: Advised Jane to rise slowly from sitting to standing, maintain steady fluid intake through the day, and continue lisinopril 10 mg at 8:00 am without skipping or altering her dose. Reinforced avoiding large amounts of grapefruit or grapefruit juice while taking atorvastatin 20 mg (using orange or apple juice instead) and keeping weekly dark leafy greens such as spinach consistent while taking warfarin 5 mg. Suggested keeping a labelled single midday dose of calcium citrate + D3 500 mg in a travel pill case on errand days while maintaining at least 4 hours after levothyroxine 50 mcg.\n2. Safety guidance: Instructed Jane to contact her prescriber promptly—or seek urgent medical care—if lightheadedness worsens, becomes frequent, or occurs with fainting, chest discomfort, or weakness.\n3. Follow-up plan: Pharmacist to follow up with Jane by phone in 1 week to review her Health Diary for any recurring lightheadedness and check whether a midday travel case improves calcium citrate + D3 500 mg consistency.',
    ].join('\n\n'),
  },
  {
    daysAgo: 45,
    pharmacistName: 'Marcus Patel, RPh',
    title: 'Refill pickup and morning routine counselling',
    summary:
      'Reviewed morning coffee spacing with levothyroxine, taking metformin with meals to reduce mild stomach upset, and maintaining consistent evening dosing.',
    fullText: [
      'Data:\nJane Doe visited Oakridge Community Pharmacy for a routine prescription refill and asked whether drinking her usual morning cup of coffee right after levothyroxine 50 mcg could affect absorption. She also mentioned occasional mild stomach upset when breakfast is delayed after her morning metformin 500 mg. Current medications and doses for her recorded conditions (hypothyroidism, type 2 diabetes, high blood pressure, atrial fibrillation, high cholesterol, and low bone density) were verified unchanged: levothyroxine 50 mcg at 7:00 am, metformin 500 mg at 8:00 am and 6:00 pm, lisinopril 10 mg at 8:00 am, calcium citrate + D3 500 mg at 12:00 pm, warfarin 5 mg at 6:00 pm, and atorvastatin 20 mg at 9:00 pm. She reported good overall adherence and denied unusual bruising, severe abdominal pain, or new symptoms.',
      'Assessment:\nTaking levothyroxine 50 mcg too close to coffee or breakfast can reduce absorption and make thyroid hormone levels less predictable in hypothyroidism. Taking metformin 500 mg before food is a common contributor to mild, short-lived stomach upset in type 2 diabetes. Her midday calcium citrate + D3 500 mg dose is already well separated from her 7:00 am levothyroxine 50 mcg dose, and no prescription or dose adjustments are needed.',
      'Plan:\n1. Counselling provided: Counselled Jane to take levothyroxine 50 mcg at 7:00 am with plain water only and wait 30 to 60 minutes before coffee or breakfast. Advised taking metformin 500 mg right with breakfast and dinner—waiting to take the morning tablet with breakfast when meals run late—to help prevent stomach upset. Reminded her to avoid potassium salt substitutes while taking lisinopril 10 mg and to keep evening warfarin 5 mg and bedtime atorvastatin 20 mg doses consistent.\n2. Self-monitoring: Encouraged Jane to record any stomach upset or timing notes in her Health Diary for review.\n3. Follow-up plan: Arranged a quarterly medication review and timing check with Dr. Hannah Brooks, PharmD in 4 to 5 weeks to confirm that morning coffee spacing and mealtime metformin dosing are working comfortably.',
    ].join('\n\n'),
  },
]);

export interface JaneSeedSymptom {
  daysAgo: number;
  description: string;
  onsetTime: string;
  severity: SymptomSeverity;
  dailyImpact: SymptomImpact;
  ongoing: SymptomOngoing;
}

export interface JaneSeedDosePlan {
  daysAgo: number;
  medCode: string;
  scheduledTime: string;
  status: DoseStatus;
  source: DoseLogSource;
  takenAt: string | null;
  reason: string;
  note: string;
  events: Array<{
    eventType: ReminderEventType;
    time: string; // HH:MM on that scheduledDate
    snoozeUntilTime?: string; // HH:MM
  }>;
}

export interface JaneSeedCheck {
  daysAgo: number;
  queryItems: string[];
  overallOutcome: 'avoid' | 'space_apart' | 'keep_steady' | 'no_known_conflict';
  summaryHeadline: string;
  summaryAction: string;
}

/**
 * Exclusive 14-day fictional medication diary and reminder activity history for Jane Doe.
 * Covers daysAgo 13 through 1 (leaving Today clean for live interactions).
 * Explicitly includes all four required reminder scenarios with timestamps consistent with her schedule:
 *  1) Marked taken directly from a reminder
 *  2) Snoozed once or twice, then marked taken
 *  3) Dismissed, with the dose remaining Not recorded
 *  4) Dismissed, then later manually recorded as Taken or Missed
 */
export const JANE_DOE_14_DAY_SYMPTOMS: readonly JaneSeedSymptom[] = Object.freeze([
  {
    daysAgo: 11,
    description: 'Mild stomach upset about an hour after breakfast.',
    onsetTime: '09:15',
    severity: 'Mild',
    dailyImpact: 'A little',
    ongoing: 'No',
  },
  {
    daysAgo: 6,
    description: 'Felt slightly lightheaded when standing up after lunch.',
    onsetTime: '13:10',
    severity: 'Mild',
    dailyImpact: 'A little',
    ongoing: 'Comes and goes',
  },
  {
    daysAgo: 2,
    description: 'Mild muscle ache in calves after evening walk.',
    onsetTime: 'Not sure',
    severity: 'Mild',
    dailyImpact: 'Not at all',
    ongoing: 'Yes',
  },
]);

export interface JaneSeedDiaryNote {
  daysAgo: number;
  loggedTime: string;
  content: string;
}

export const JANE_DOE_14_DAY_DIARY_NOTES: readonly JaneSeedDiaryNote[] = Object.freeze([
  {
    daysAgo: 10,
    loggedTime: '08:34',
    content: 'Metformin (500 mg): Finished breakfast a little later than usual.',
  },
  {
    daysAgo: 9,
    loggedTime: '21:42',
    content:
      'Atorvastatin (20 mg): Took right before going to sleep after dismissing the earlier reminder.',
  },
  {
    daysAgo: 8,
    loggedTime: '12:02',
    content:
      'Calcium Citrate + D3 (500 mg): Was out running errands during lunch and forgot to pack a tablet.',
  },
  {
    daysAgo: 7,
    loggedTime: '07:19',
    content:
      'Levothyroxine (50 mcg): Took a little later than usual this morning and waited 45 minutes before coffee.',
  },
  {
    daysAgo: 4,
    loggedTime: '18:18',
    content:
      'Warfarin (5 mg): Snoozed evening reminder while preparing dinner, then took with meal.',
  },
  {
    daysAgo: 3,
    loggedTime: '08:32',
    content: 'Metformin (500 mg): Finished breakfast a little later than usual.',
  },
  {
    daysAgo: 2,
    loggedTime: '12:05',
    content:
      'Calcium Citrate + D3 (500 mg): Was out running errands during lunch and forgot to pack a tablet.',
  },
  {
    daysAgo: 1,
    loggedTime: '08:28',
    content: 'Metformin (500 mg): Finished breakfast a little later than usual.',
  },
  {
    daysAgo: 1,
    loggedTime: '21:35',
    content:
      'Atorvastatin (20 mg): Took right before going to sleep after dismissing the earlier reminder.',
  },
]);

export const JANE_DOE_14_DAY_CHECKS: readonly JaneSeedCheck[] = Object.freeze([
  {
    daysAgo: 9,
    queryItems: ['Spinach salad'],
    overallOutcome: 'keep_steady',
    summaryHeadline: 'Keep leafy greens steady with warfarin',
    summaryAction:
      'You can eat spinach salad, just keep your weekly amount of dark leafy greens about the same.',
  },
  {
    daysAgo: 4,
    queryItems: ['Grapefruit juice'],
    overallOutcome: 'avoid',
    summaryHeadline: 'Avoid large amounts of grapefruit juice with atorvastatin',
    summaryAction:
      'Skip grapefruit juice or switch to orange or apple juice while taking atorvastatin.',
  },
  {
    daysAgo: 1,
    queryItems: ['Morning coffee'],
    overallOutcome: 'space_apart',
    summaryHeadline: 'Wait after levothyroxine before drinking coffee',
    summaryAction:
      'Take levothyroxine with plain water, then wait 30 to 60 minutes before coffee or breakfast.',
  },
]);

export function buildJaneDoe14DayDosePlans(): JaneSeedDosePlan[] {
  const plans: JaneSeedDosePlan[] = [];

  for (let daysAgo = 13; daysAgo >= 1; daysAgo--) {
    // 1. Levothyroxine 07:00 — mostly marked taken directly from reminder, one day snoozed once
    if (daysAgo === 7) {
      plans.push({
        daysAgo,
        medCode: 'levo',
        scheduledTime: '07:00',
        status: 'taken',
        source: 'reminder',
        takenAt: '07:19',
        reason: '',
        note: '',
        events: [
          { eventType: 'snoozed', time: '07:00', snoozeUntilTime: '07:15' },
          { eventType: 'marked_taken', time: '07:19' },
        ],
      });
    } else {
      const minute = String(2 + (daysAgo % 5)).padStart(2, '0');
      plans.push({
        daysAgo,
        medCode: 'levo',
        scheduledTime: '07:00',
        status: 'taken',
        source: 'reminder',
        takenAt: `07:${minute}`,
        reason: '',
        note: '',
        events: [{ eventType: 'marked_taken', time: `07:${minute}` }],
      });
    }

    // 2. Metformin 08:00 — includes snoozed twice then marked taken (daysAgo 10, 3, 1)
    if (daysAgo === 10 || daysAgo === 3 || daysAgo === 1) {
      const takenTime = daysAgo === 1 ? '08:28' : daysAgo === 3 ? '08:32' : '08:34';
      plans.push({
        daysAgo,
        medCode: 'metformin',
        scheduledTime: '08:00',
        status: 'taken',
        source: 'reminder',
        takenAt: takenTime,
        reason: '',
        note: 'Finished breakfast a little later than usual.',
        events: [
          { eventType: 'snoozed', time: '08:00', snoozeUntilTime: '08:15' },
          { eventType: 'snoozed', time: '08:15', snoozeUntilTime: '08:30' },
          { eventType: 'marked_taken', time: takenTime },
        ],
      });
    } else {
      const minute = String(3 + (daysAgo % 6)).padStart(2, '0');
      plans.push({
        daysAgo,
        medCode: 'metformin',
        scheduledTime: '08:00',
        status: 'taken',
        source: 'reminder',
        takenAt: `08:${minute}`,
        reason: '',
        note: '',
        events: [{ eventType: 'marked_taken', time: `08:${minute}` }],
      });
    }

    // 3. Lisinopril 08:00 — marked taken directly from reminder
    const lisMin = String(4 + (daysAgo % 5)).padStart(2, '0');
    plans.push({
      daysAgo,
      medCode: 'lisinopril',
      scheduledTime: '08:00',
      status: 'taken',
      source: 'reminder',
      takenAt: `08:${lisMin}`,
      reason: '',
      note: '',
      events: [{ eventType: 'marked_taken', time: `08:${lisMin}` }],
    });

    // 4. Calcium Citrate + D3 12:00 — demonstrates:
    //    - Dismissed and remaining Not recorded (daysAgo 12, 5, 1)
    //    - Dismissed then manually logged Missed (daysAgo 8, 2)
    //    - Snoozed once then marked taken (daysAgo 6)
    //    - Marked taken directly from reminder (other days)
    if (daysAgo === 12 || daysAgo === 5 || daysAgo === 1) {
      const dismissTime = daysAgo === 1 ? '12:03' : daysAgo === 5 ? '12:04' : '12:06';
      plans.push({
        daysAgo,
        medCode: 'calcium',
        scheduledTime: '12:00',
        status: 'not_recorded',
        source: 'reminder',
        takenAt: null,
        reason: '',
        note: '',
        events: [{ eventType: 'dismissed', time: dismissTime }],
      });
    } else if (daysAgo === 8 || daysAgo === 2) {
      const dismissTime = daysAgo === 2 ? '12:05' : '12:02';
      plans.push({
        daysAgo,
        medCode: 'calcium',
        scheduledTime: '12:00',
        status: 'missed',
        source: 'manual',
        takenAt: null,
        reason: 'Forgot',
        note: 'Was out running errands during lunch and forgot to pack a tablet.',
        events: [{ eventType: 'dismissed', time: dismissTime }],
      });
    } else if (daysAgo === 6) {
      plans.push({
        daysAgo,
        medCode: 'calcium',
        scheduledTime: '12:00',
        status: 'taken',
        source: 'reminder',
        takenAt: '12:19',
        reason: '',
        note: '',
        events: [
          { eventType: 'snoozed', time: '12:00', snoozeUntilTime: '12:15' },
          { eventType: 'marked_taken', time: '12:19' },
        ],
      });
    } else {
      const min = String(5 + (daysAgo % 7)).padStart(2, '0');
      plans.push({
        daysAgo,
        medCode: 'calcium',
        scheduledTime: '12:00',
        status: 'taken',
        source: 'reminder',
        takenAt: `12:${min}`,
        reason: '',
        note: '',
        events: [{ eventType: 'marked_taken', time: `12:${min}` }],
      });
    }

    // 5. Metformin 18:00 — marked taken from reminder
    const pmMin = String(4 + (daysAgo % 8)).padStart(2, '0');
    plans.push({
      daysAgo,
      medCode: 'metformin',
      scheduledTime: '18:00',
      status: 'taken',
      source: 'reminder',
      takenAt: `18:${pmMin}`,
      reason: '',
      note: '',
      events: [{ eventType: 'marked_taken', time: `18:${pmMin}` }],
    });

    // 6. Warfarin 18:00 — snoozed once then marked taken on daysAgo 11 and 4
    if (daysAgo === 11 || daysAgo === 4) {
      plans.push({
        daysAgo,
        medCode: 'warfarin',
        scheduledTime: '18:00',
        status: 'taken',
        source: 'reminder',
        takenAt: '18:18',
        reason: '',
        note: '',
        events: [
          { eventType: 'snoozed', time: '18:00', snoozeUntilTime: '18:15' },
          { eventType: 'marked_taken', time: '18:18' },
        ],
      });
    } else {
      const wMin = String(5 + (daysAgo % 6)).padStart(2, '0');
      plans.push({
        daysAgo,
        medCode: 'warfarin',
        scheduledTime: '18:00',
        status: 'taken',
        source: 'reminder',
        takenAt: `18:${wMin}`,
        reason: '',
        note: '',
        events: [{ eventType: 'marked_taken', time: `18:${wMin}` }],
      });
    }

    // 7. Atorvastatin 21:00 — dismissed then manually recorded as Taken on daysAgo 9 and 1
    if (daysAgo === 9 || daysAgo === 1) {
      const takenTime = daysAgo === 1 ? '21:35' : '21:42';
      plans.push({
        daysAgo,
        medCode: 'atorvastatin',
        scheduledTime: '21:00',
        status: 'taken',
        source: 'manual',
        takenAt: takenTime,
        reason: '',
        note: 'Took right before going to sleep after dismissing the earlier reminder.',
        events: [{ eventType: 'dismissed', time: '21:02' }],
      });
    } else {
      const aMin = String(2 + (daysAgo % 7)).padStart(2, '0');
      plans.push({
        daysAgo,
        medCode: 'atorvastatin',
        scheduledTime: '21:00',
        status: 'taken',
        source: 'reminder',
        takenAt: `21:${aMin}`,
        reason: '',
        note: '',
        events: [{ eventType: 'marked_taken', time: `21:${aMin}` }],
      });
    }
  }

  return plans;
}

/**
 * 10 hardcoded, immutable synthetic patient templates for atomic pharmacy onboarding.
 * Users never see or pick from this pool. Once assigned, a template is permanently used.
 */
export const SYNTHETIC_TEMPLATES: readonly SyntheticPatientTemplate[] = Object.freeze([
  Object.freeze({
    templateId: 'tpl_01',
    name: 'Robert Morales',
    age: 62,
    routineSummary: 'Morning blood pressure and water pill, plus evening cholesterol tablet.',
    diagnoses: Object.freeze(['High blood pressure', 'High cholesterol']),
    conditionSummary: 'High blood pressure and high cholesterol.',
    pharmacyName: 'Cedar Grove Pharmacy',
    pharmacyPhone: '(555) 310-4421',
    breakfastTime: '07:30',
    lunchTime: '12:30',
    dinnerTime: '18:30',
    bedtime: '22:00',
    habitsNotes: 'Walks in the morning and drinks decaf tea after dinner.',
    medications: Object.freeze([
      {
        code: 'losartan',
        name: 'Losartan',
        genericName: 'losartan',
        strength: '50 mg',
        directions: 'Take 1 tablet once daily in the morning.',
        recordedPurpose:
          'Prescribed for high blood pressure to help relax your blood vessels and lower blood pressure.',
        scheduledTimes: ['08:00'],
        timingNotes: 'Avoid potassium salt substitutes unless recommended.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'hctz',
        name: 'Hydrochlorothiazide',
        genericName: 'hydrochlorothiazide',
        strength: '25 mg',
        directions: 'Take 1 tablet in the morning with breakfast.',
        recordedPurpose:
          'Prescribed for high blood pressure to help your body clear extra salt and fluid.',
        scheduledTimes: ['08:00'],
        timingNotes: 'Taking early helps avoid nighttime bathroom trips.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'simvastatin',
        name: 'Simvastatin',
        genericName: 'simvastatin',
        strength: '20 mg',
        directions: 'Take 1 tablet once daily in the evening.',
        recordedPurpose:
          'Prescribed for high cholesterol to help lower LDL cholesterol levels.',
        scheduledTimes: ['21:00'],
        timingNotes: 'Do not drink grapefruit juice while taking simvastatin.',
        provenance: 'imported_pharmacy' as const,
      },
    ]),
    consultationNote: Object.freeze({
      daysAgo: 8,
      pharmacistName: 'Dr. Priya Nair, PharmD',
      title: 'New refill counseling — blood pressure and cholesterol',
      summary: 'Reviewed morning water pill timing and avoiding grapefruit with simvastatin.',
      fullText:
        'Counseled Robert Morales on taking hydrochlorothiazide 25 mg with breakfast to avoid evening trips to the restroom. Reminded him to avoid grapefruit and grapefruit juice completely with simvastatin 20 mg and to check before using salt substitutes with losartan.',
    }),
  }),
  Object.freeze({
    templateId: 'tpl_02',
    name: 'Evelyn Park',
    age: 74,
    routineSummary: 'Twice-daily blood thinner, heart rate medicine, and afternoon iron supplement.',
    diagnoses: Object.freeze(['Atrial fibrillation', 'Iron-deficiency anemia']),
    conditionSummary: 'Atrial fibrillation and iron-deficiency anemia.',
    pharmacyName: 'Harborview Family Pharmacy',
    pharmacyPhone: '(555) 482-1190',
    breakfastTime: '08:00',
    lunchTime: '12:30',
    dinnerTime: '18:00',
    bedtime: '21:30',
    habitsNotes: 'Takes afternoon tea with milk.',
    medications: Object.freeze([
      {
        code: 'apixaban',
        name: 'Apixaban',
        genericName: 'apixaban',
        strength: '5 mg',
        directions: 'Take 1 tablet twice daily, 12 hours apart.',
        recordedPurpose:
          'Prescribed for atrial fibrillation to help prevent blood clots and lower stroke risk.',
        scheduledTimes: ['08:00', '20:00'],
        timingNotes: 'Avoid St. John’s wort and check before taking NSAID pain relievers.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'metoprolol',
        name: 'Metoprolol Succinate',
        genericName: 'metoprolol',
        strength: '50 mg',
        directions: 'Take 1 extended-release tablet once daily with breakfast.',
        recordedPurpose:
          'Prescribed for atrial fibrillation to help keep your heart rate steady and controlled.',
        scheduledTimes: ['08:00'],
        timingNotes: 'Take with or right after a meal.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'iron',
        name: 'Ferrous Sulfate',
        genericName: 'ferrous sulfate',
        strength: '325 mg',
        directions: 'Take 1 tablet in the afternoon with water.',
        recordedPurpose:
          'Prescribed for iron-deficiency anemia to rebuild your body’s iron stores and support energy.',
        scheduledTimes: ['14:00'],
        timingNotes: 'Avoid taking with tea, coffee, or dairy for 2 hours.',
        provenance: 'imported_pharmacy' as const,
      },
    ]),
    consultationNote: Object.freeze({
      daysAgo: 10,
      pharmacistName: 'Dr. Marcus Bell, PharmD',
      title: 'Iron absorption and blood thinner check',
      summary: 'Reviewed spacing iron away from tea and milk, and checking pain relievers with apixaban.',
      fullText:
        'Reviewed Evelyn Park’s twice-daily apixaban 5 mg schedule (8:00 am and 8:00 pm) and advised asking before using ibuprofen or naproxen. Discussed taking ferrous sulfate 325 mg at 2:00 pm away from dairy and black tea so her body absorbs it well.',
    }),
  }),
  Object.freeze({
    templateId: 'tpl_03',
    name: 'David Okafor',
    age: 55,
    routineSummary: 'Morning stomach acid medicine, diabetes tablets with meals, and vitamin B12.',
    diagnoses: Object.freeze(['Acid reflux (GERD)', 'Type 2 diabetes', 'Low vitamin B12']),
    conditionSummary: 'Acid reflux (GERD), type 2 diabetes, and low vitamin B12.',
    pharmacyName: 'Westside Neighborhood Pharmacy',
    pharmacyPhone: '(555) 604-7722',
    breakfastTime: '07:30',
    lunchTime: '12:00',
    dinnerTime: '19:00',
    bedtime: '22:30',
    habitsNotes: 'Commutes early on weekdays and eats dinner around 7 pm.',
    medications: Object.freeze([
      {
        code: 'omeprazole',
        name: 'Omeprazole',
        genericName: 'omeprazole',
        strength: '20 mg',
        directions: 'Take 1 capsule 30 to 60 minutes before breakfast.',
        recordedPurpose:
          'Prescribed for acid reflux (GERD) to reduce stomach acid and ease heartburn.',
        scheduledTimes: ['07:00'],
        timingNotes: 'Swallow whole before your first meal.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'metformin',
        name: 'Metformin',
        genericName: 'metformin',
        strength: '1000 mg',
        directions: 'Take 1 tablet twice daily with breakfast and dinner.',
        recordedPurpose:
          'Prescribed for type 2 diabetes to help keep your blood sugar levels steady.',
        scheduledTimes: ['07:30', '19:00'],
        timingNotes: 'Limit alcohol while taking metformin.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'b12',
        name: 'Vitamin B12',
        genericName: 'cyanocobalamin',
        strength: '1000 mcg',
        directions: 'Take 1 tablet once daily with breakfast.',
        recordedPurpose:
          'Recommended for low vitamin B12 to replenish B12 levels and support nerve health.',
        scheduledTimes: ['07:30'],
        timingNotes: 'Recommended alongside long-term metformin and omeprazole.',
        provenance: 'imported_pharmacy' as const,
      },
    ]),
    consultationNote: Object.freeze({
      daysAgo: 6,
      pharmacistName: 'Dr. Claire Nguyen, PharmD',
      title: 'Reflux timing and diabetes refill review',
      summary: 'Confirmed omeprazole before breakfast and metformin with meals.',
      fullText:
        'Confirmed David Okafor takes omeprazole 20 mg at 7:00 am before breakfast for best acid control. Reviewed taking metformin 1000 mg with breakfast and dinner to prevent stomach upset and keeping alcohol intake modest.',
    }),
  }),
  Object.freeze({
    templateId: 'tpl_04',
    name: 'Sofia Alvarez',
    age: 41,
    routineSummary: 'Morning mood medicine, allergy tablet, and evening magnesium.',
    diagnoses: Object.freeze([
      'Generalized anxiety',
      'Seasonal allergies',
      'Occasional sleep difficulty',
    ]),
    conditionSummary: 'Generalized anxiety, seasonal allergies, and occasional sleep difficulty.',
    pharmacyName: 'Sunridge Pharmacy',
    pharmacyPhone: '(555) 719-3304',
    breakfastTime: '08:00',
    lunchTime: '12:30',
    dinnerTime: '18:30',
    bedtime: '22:00',
    habitsNotes: 'Sometimes takes herbal teas before bed.',
    medications: Object.freeze([
      {
        code: 'sertraline',
        name: 'Sertraline',
        genericName: 'sertraline',
        strength: '50 mg',
        directions: 'Take 1 tablet once daily in the morning.',
        recordedPurpose:
          'Prescribed for generalized anxiety to help ease daily worry and support steady mood.',
        scheduledTimes: ['08:00'],
        timingNotes: 'Avoid St. John’s wort and check herbal supplements.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'cetirizine',
        name: 'Cetirizine',
        genericName: 'cetirizine',
        strength: '10 mg',
        directions: 'Take 1 tablet once daily for seasonal allergies.',
        recordedPurpose:
          'Recommended for seasonal allergies to relieve sneezing, itchy eyes, and congestion.',
        scheduledTimes: ['08:00'],
        timingNotes: 'May cause mild drowsiness in some people.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'magnesium',
        name: 'Magnesium Glycinate',
        genericName: 'magnesium glycinate',
        strength: '200 mg',
        directions: 'Take 1 capsule in the evening.',
        recordedPurpose:
          'Recommended for occasional sleep difficulty to support evening relaxation.',
        scheduledTimes: ['21:00'],
        timingNotes: 'Take with a small snack if it bothers your stomach.',
        provenance: 'imported_pharmacy' as const,
      },
    ]),
    consultationNote: Object.freeze({
      daysAgo: 14,
      pharmacistName: 'Dr. Samira Patel, PharmD',
      title: 'Initial sertraline counseling',
      summary: 'Reviewed avoiding St. John’s wort and checking sleep teas with sertraline.',
      fullText:
        'Counseled Sofia Alvarez on taking sertraline 50 mg consistently every morning. Highlighted avoiding St. John’s wort and verifying multi-herb calming teas before use.',
    }),
  }),
  Object.freeze({
    templateId: 'tpl_05',
    name: 'Arthur Lindholm',
    age: 71,
    routineSummary: 'Morning antibiotic course, blood pressure tablet, and evening bone medicine.',
    diagnoses: Object.freeze([
      'Urinary tract infection',
      'High blood pressure',
      'Low bone density (osteopenia)',
    ]),
    conditionSummary: 'Urinary tract infection, high blood pressure, and low bone density.',
    pharmacyName: 'Northstar Apothecary',
    pharmacyPhone: '(555) 890-2218',
    breakfastTime: '08:00',
    lunchTime: '12:00',
    dinnerTime: '17:30',
    bedtime: '21:00',
    habitsNotes: 'Eats yogurt most mornings for breakfast.',
    medications: Object.freeze([
      {
        code: 'cipro',
        name: 'Ciprofloxacin',
        genericName: 'ciprofloxacin',
        strength: '500 mg',
        directions: 'Take 1 tablet every 12 hours for 7 days.',
        recordedPurpose:
          'Prescribed for a urinary tract infection to clear the bacterial infection over a 7-day course.',
        scheduledTimes: ['08:00', '20:00'],
        timingNotes: 'Keep at least 2 hours before or 6 hours after dairy, calcium, or antacids.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'amlodipine',
        name: 'Amlodipine',
        genericName: 'amlodipine',
        strength: '5 mg',
        directions: 'Take 1 tablet once daily in the morning.',
        recordedPurpose:
          'Prescribed for high blood pressure to help relax blood vessels and keep blood pressure controlled.',
        scheduledTimes: ['08:00'],
        timingNotes: 'Can be taken with or without food.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'calcium',
        name: 'Calcium Carbonate',
        genericName: 'calcium carbonate',
        strength: '600 mg',
        directions: 'Take 1 tablet with dinner.',
        recordedPurpose:
          'Recommended for low bone density (osteopenia) to support bone strength.',
        scheduledTimes: ['17:30'],
        timingNotes: 'Do not take at the same time as ciprofloxacin.',
        provenance: 'imported_pharmacy' as const,
      },
    ]),
    consultationNote: Object.freeze({
      daysAgo: 3,
      pharmacistName: 'Dr. Ethan Kowalski, PharmD',
      title: 'Short-term antibiotic spacing note',
      summary: 'Flagged yogurt and calcium spacing around ciprofloxacin doses.',
      fullText:
        'Dispensed 7-day ciprofloxacin 500 mg course for Arthur Lindholm. Explained that dairy products like yogurt and calcium supplements block absorption of ciprofloxacin; keep dairy and calcium at least 2 hours before or 6 hours after each dose.',
    }),
  }),
  Object.freeze({
    templateId: 'tpl_06',
    name: 'Grace Mensah',
    age: 59,
    routineSummary: 'Morning thyroid and blood pressure tablets, plus evening vitamin D.',
    diagnoses: Object.freeze(['Hypothyroidism', 'High blood pressure', 'Vitamin D deficiency']),
    conditionSummary: 'Hypothyroidism, high blood pressure, and vitamin D deficiency.',
    pharmacyName: 'Maplewood Pharmacy',
    pharmacyPhone: '(555) 212-6655',
    breakfastTime: '08:00',
    lunchTime: '13:00',
    dinnerTime: '18:30',
    bedtime: '22:00',
    habitsNotes: 'Drinks soy milk smoothies some mornings.',
    medications: Object.freeze([
      {
        code: 'levo',
        name: 'Levothyroxine',
        genericName: 'levothyroxine',
        strength: '75 mcg',
        directions: 'Take 1 tablet 30 to 60 minutes before breakfast.',
        recordedPurpose:
          'Prescribed for hypothyroidism to replace thyroid hormone and keep levels in range.',
        scheduledTimes: ['07:00'],
        timingNotes: 'Space soy products, coffee, and calcium away from this dose.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'valsartan',
        name: 'Valsartan',
        genericName: 'valsartan',
        strength: '80 mg',
        directions: 'Take 1 tablet once daily in the morning.',
        recordedPurpose:
          'Prescribed for high blood pressure to help lower blood pressure and protect blood vessels.',
        scheduledTimes: ['08:30'],
        timingNotes: 'Avoid potassium salt substitutes.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'vitd',
        name: 'Vitamin D3',
        genericName: 'cholecalciferol',
        strength: '2000 IU',
        directions: 'Take 1 softgel once daily with dinner.',
        recordedPurpose:
          'Recommended for vitamin D deficiency to restore vitamin D levels and support bone health.',
        scheduledTimes: ['18:30'],
        timingNotes: 'Absorbs best with a meal containing healthy fats.',
        provenance: 'imported_pharmacy' as const,
      },
    ]),
    consultationNote: Object.freeze({
      daysAgo: 11,
      pharmacistName: 'Dr. Hannah Brooks, PharmD',
      title: 'Thyroid dose follow-up',
      summary: 'Reviewed spacing morning soy smoothies from levothyroxine.',
      fullText:
        'Discussed Grace Mensah’s morning routine. Noted soy foods can reduce levothyroxine absorption when taken too closely; advised keeping levothyroxine at 7:00 am with plain water and keeping breakfast smoothies consistent.',
    }),
  }),
  Object.freeze({
    templateId: 'tpl_07',
    name: 'Kenneth Sato',
    age: 66,
    routineSummary: 'Morning heart tablet, gout prevention pill, and evening cholesterol medicine.',
    diagnoses: Object.freeze(['Gout', 'Coronary artery disease', 'High cholesterol']),
    conditionSummary: 'Gout, coronary artery disease, and high cholesterol.',
    pharmacyName: 'Pacific View Pharmacy',
    pharmacyPhone: '(555) 440-9012',
    breakfastTime: '08:00',
    lunchTime: '12:00',
    dinnerTime: '18:00',
    bedtime: '21:30',
    habitsNotes: 'Drinks green tea at lunch and limits red meat.',
    medications: Object.freeze([
      {
        code: 'allopurinol',
        name: 'Allopurinol',
        genericName: 'allopurinol',
        strength: '300 mg',
        directions: 'Take 1 tablet once daily after breakfast.',
        recordedPurpose:
          'Prescribed for gout to lower uric acid levels and help prevent painful flare-ups.',
        scheduledTimes: ['08:30'],
        timingNotes: 'Drink plenty of water throughout the day.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'clopidogrel',
        name: 'Clopidogrel',
        genericName: 'clopidogrel',
        strength: '75 mg',
        directions: 'Take 1 tablet once daily in the morning.',
        recordedPurpose:
          'Prescribed for coronary artery disease to help keep platelets from clumping and forming clots.',
        scheduledTimes: ['08:30'],
        timingNotes: 'Check before taking omeprazole or esomeprazole for heartburn.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'rosuvastatin',
        name: 'Rosuvastatin',
        genericName: 'rosuvastatin',
        strength: '10 mg',
        directions: 'Take 1 tablet once daily in the evening.',
        recordedPurpose:
          'Prescribed for high cholesterol to help lower LDL cholesterol and protect your arteries.',
        scheduledTimes: ['20:30'],
        timingNotes: 'Avoid aluminum or magnesium antacids within 2 hours.',
        provenance: 'imported_pharmacy' as const,
      },
    ]),
    consultationNote: Object.freeze({
      daysAgo: 9,
      pharmacistName: 'Dr. Daniel Cho, PharmD',
      title: 'Heartburn medicine caution with clopidogrel',
      summary: 'Advised checking OTC heartburn pills and spacing antacids from rosuvastatin.',
      fullText:
        'Reviewed Kenneth Sato’s refills. Flagged that over-the-counter omeprazole can make clopidogrel less effective and advised checking with the pharmacy before starting heartburn products. Also noted spacing aluminum/magnesium antacids 2 hours away from rosuvastatin.',
    }),
  }),
  Object.freeze({
    templateId: 'tpl_08',
    name: 'Miriam Goldstein',
    age: 77,
    routineSummary: 'Morning bone health pill, midday eye vitamins, and evening heart rhythm tablet.',
    diagnoses: Object.freeze([
      'Osteoporosis',
      'Atrial fibrillation',
      'Heart failure with fluid retention',
    ]),
    conditionSummary: 'Osteoporosis, atrial fibrillation, and heart failure with fluid retention.',
    pharmacyName: 'Brookline Corner Pharmacy',
    pharmacyPhone: '(555) 553-1844',
    breakfastTime: '08:00',
    lunchTime: '12:30',
    dinnerTime: '18:00',
    bedtime: '21:00',
    habitsNotes: 'Drinks orange juice with breakfast.',
    medications: Object.freeze([
      {
        code: 'alendronate',
        name: 'Alendronate',
        genericName: 'alendronate',
        strength: '70 mg',
        directions: 'Take 1 tablet once weekly on Sunday morning with plain water.',
        recordedPurpose:
          'Prescribed for osteoporosis to slow bone loss and help protect against fractures.',
        scheduledTimes: ['07:00'],
        timingNotes: 'Stay upright and wait at least 30 minutes before food, juice, or other pills.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'digoxin',
        name: 'Digoxin',
        genericName: 'digoxin',
        strength: '125 mcg',
        directions: 'Take 1 tablet once daily at midday.',
        recordedPurpose:
          'Prescribed for atrial fibrillation to help regulate your heart rate and strengthen each heartbeat.',
        scheduledTimes: ['12:30'],
        timingNotes: 'Avoid black licorice and high-bran meals right with this tablet.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'furosemide',
        name: 'Furosemide',
        genericName: 'furosemide',
        strength: '20 mg',
        directions: 'Take 1 tablet once daily in the morning.',
        recordedPurpose:
          'Prescribed for heart failure with fluid retention to help clear excess fluid and reduce swelling.',
        scheduledTimes: ['08:00'],
        timingNotes: 'Tell your doctor if you feel dizzy or weak.',
        provenance: 'imported_pharmacy' as const,
      },
    ]),
    consultationNote: Object.freeze({
      daysAgo: 15,
      pharmacistName: 'Dr. Rachel Stern, PharmD',
      title: 'Weekly bone pill and digoxin counseling',
      summary: 'Reviewed plain water rule for alendronate and avoiding black licorice with digoxin.',
      fullText:
        'Reviewed Miriam Goldstein’s weekly alendronate 70 mg instructions: plain tap water only, stay upright 30 minutes before orange juice or breakfast. Also noted avoiding natural black licorice while taking digoxin and furosemide.',
    }),
  }),
  Object.freeze({
    templateId: 'tpl_09',
    name: 'Carlos Ramirez',
    age: 49,
    routineSummary: 'Morning asthma controller, nerve pain capsule twice daily, and fish oil.',
    diagnoses: Object.freeze(['Diabetic nerve pain', 'Asthma', 'Elevated triglycerides']),
    conditionSummary: 'Diabetic nerve pain, asthma, and elevated triglycerides.',
    pharmacyName: 'Valley Care Pharmacy',
    pharmacyPhone: '(555) 678-9023',
    breakfastTime: '07:30',
    lunchTime: '12:30',
    dinnerTime: '19:00',
    bedtime: '22:30',
    habitsNotes: 'Occasionally uses antacids after spicy meals.',
    medications: Object.freeze([
      {
        code: 'gabapentin',
        name: 'Gabapentin',
        genericName: 'gabapentin',
        strength: '300 mg',
        directions: 'Take 1 capsule twice daily (morning and evening).',
        recordedPurpose:
          'Prescribed for diabetic nerve pain to help calm overactive nerve signals and reduce tingling or burning.',
        scheduledTimes: ['08:00', '20:00'],
        timingNotes: 'Wait at least 2 hours after aluminum or magnesium antacids.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'montelukast',
        name: 'Montelukast',
        genericName: 'montelukast',
        strength: '10 mg',
        directions: 'Take 1 tablet once daily in the evening.',
        recordedPurpose:
          'Prescribed for asthma to help reduce airway inflammation and prevent daily symptoms.',
        scheduledTimes: ['20:00'],
        timingNotes: 'Take at about the same time each evening.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'omega3',
        name: 'Omega-3 Fish Oil',
        genericName: 'omega-3 fatty acids',
        strength: '1000 mg',
        directions: 'Take 1 softgel daily with breakfast.',
        recordedPurpose:
          'Recommended for elevated triglycerides to help support healthier blood fat levels.',
        scheduledTimes: ['07:30'],
        timingNotes: 'Taking with food helps prevent fishy aftertaste.',
        provenance: 'imported_pharmacy' as const,
      },
    ]),
    consultationNote: Object.freeze({
      daysAgo: 7,
      pharmacistName: 'Dr. Luis Herrera, PharmD',
      title: 'Antacid spacing with gabapentin',
      summary: 'Explained waiting 2 hours after antacids before taking gabapentin.',
      fullText:
        'Counseled Carlos Ramirez that magnesium/aluminum antacids lower how much gabapentin gets absorbed. Advised leaving at least a 2-hour gap after antacids before taking gabapentin.',
    }),
  }),
  Object.freeze({
    templateId: 'tpl_10',
    name: 'Patricia Jenkins',
    age: 64,
    routineSummary: 'Morning blood pressure and arthritis tablets, plus evening heartburn capsule.',
    diagnoses: Object.freeze([
      'Knee osteoarthritis',
      'High blood pressure',
      'Stomach lining protection',
    ]),
    conditionSummary: 'Knee osteoarthritis, high blood pressure, and stomach protection.',
    pharmacyName: 'Elm Street Pharmacy',
    pharmacyPhone: '(555) 745-5511',
    breakfastTime: '08:00',
    lunchTime: '12:00',
    dinnerTime: '18:00',
    bedtime: '21:30',
    habitsNotes: 'Has one glass of wine on weekends.',
    medications: Object.freeze([
      {
        code: 'meloxicam',
        name: 'Meloxicam',
        genericName: 'meloxicam',
        strength: '15 mg',
        directions: 'Take 1 tablet once daily with breakfast.',
        recordedPurpose:
          'Prescribed for knee osteoarthritis to help reduce joint stiffness and pain.',
        scheduledTimes: ['08:00'],
        timingNotes: 'Avoid other NSAID pain relievers like ibuprofen or naproxen.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'enalapril',
        name: 'Enalapril',
        genericName: 'enalapril',
        strength: '10 mg',
        directions: 'Take 1 tablet once daily in the morning.',
        recordedPurpose:
          'Prescribed for high blood pressure to help relax blood vessels and lower blood pressure.',
        scheduledTimes: ['08:00'],
        timingNotes: 'Ask your pharmacist before combining daily pain relievers with enalapril.',
        provenance: 'imported_pharmacy' as const,
      },
      {
        code: 'famotidine',
        name: 'Famotidine',
        genericName: 'famotidine',
        strength: '20 mg',
        directions: 'Take 1 tablet once daily at bedtime.',
        recordedPurpose:
          'Prescribed for stomach lining protection to reduce stomach acid while taking a daily arthritis anti-inflammatory.',
        scheduledTimes: ['21:00'],
        timingNotes: 'Helps protect your stomach overnight.',
        provenance: 'imported_pharmacy' as const,
      },
    ]),
    consultationNote: Object.freeze({
      daysAgo: 5,
      pharmacistName: 'Dr. Nina Foster, PharmD',
      title: 'Pain reliever and blood pressure check',
      summary: 'Reviewed avoiding extra OTC NSAIDs and monitoring blood pressure while on meloxicam.',
      fullText:
        'Reviewed Patricia Jenkins’s medication list. Noted taking meloxicam 15 mg with breakfast and famotidine 20 mg at bedtime for stomach protection. Advised avoiding additional OTC ibuprofen or naproxen and monitoring blood pressure while using meloxicam alongside enalapril.',
    }),
  }),
]);
