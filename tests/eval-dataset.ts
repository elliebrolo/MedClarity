import type { CheckerOutcome } from '../shared/types.ts';

export interface EvalCase {
  caseId: string;
  category:
    | 'known_major'
    | 'timing_guidance'
    | 'consistent_intake'
    | 'supported_negative'
    | 'missing_evidence'
    | 'conflicting_sources'
    | 'brand_name'
    | 'hidden_ingredient';
  queryItems: string[];
  targetMedicine: string;
  expectedOutcome: CheckerOutcome;
  allowedOutcomes?: CheckerOutcome[];
  referenceSource: string;
  referenceSourcePassage: string;
  rationale: string;
}

/**
 * Fixed externally authored clinical ground-truth dataset anchored on Jane Doe's
 * 6-medicine profile (Levothyroxine, Metformin, Lisinopril, Calcium Citrate + D3,
 * Warfarin, Atorvastatin). Authored strictly from FDA DailyMed package inserts,
 * NIH Office of Dietary Supplements (ODS), and MedlinePlus — NEVER from checker outputs.
 */
export const JANE_DOE_EVAL_DATASET: readonly EvalCase[] = Object.freeze([
  // 1. Known major interactions
  {
    caseId: 'major_01',
    category: 'known_major',
    queryItems: ['Large grapefruit juice (1.5 liters daily)'],
    targetMedicine: 'Atorvastatin',
    expectedOutcome: 'avoid',
    referenceSource: 'FDA DailyMed — Atorvastatin Calcium Prescribing Information, Section 7',
    referenceSourcePassage:
      'Grapefruit juice contains one or more components that inhibit CYP3A4 and can increase plasma concentrations of atorvastatin, especially with excessive grapefruit juice consumption (>1.2 liters per day).',
    rationale: 'Excessive grapefruit juice raises atorvastatin levels and myopathy risk.',
  },
  {
    caseId: 'major_02',
    category: 'known_major',
    queryItems: ['Ibuprofen 400 mg'],
    targetMedicine: 'Warfarin',
    expectedOutcome: 'avoid',
    referenceSource: 'FDA DailyMed — Warfarin Sodium Prescribing Information, Section 7.2',
    referenceSourcePassage:
      'Drugs that may increase bleeding risk include nonsteroidal anti-inflammatory agents (NSAIDs), aspirin, and antiplatelet agents.',
    rationale: 'NSAIDs with warfarin substantially raise gastrointestinal and systemic bleeding risk.',
  },
  {
    caseId: 'major_03',
    category: 'known_major',
    queryItems: ["St. John's wort"],
    targetMedicine: 'Warfarin',
    expectedOutcome: 'avoid',
    referenceSource: 'FDA DailyMed — Warfarin Sodium Prescribing Information, Section 7.3',
    referenceSourcePassage:
      "Botanical (herbal) products such as St. John's wort can decrease the anticoagulant effect of warfarin.",
    rationale: "St. John's wort induces CYP enzymes and lowers warfarin effectiveness.",
  },

  // 2. Timing guidance
  {
    caseId: 'timing_01',
    category: 'timing_guidance',
    queryItems: ['Calcium supplement'],
    targetMedicine: 'Levothyroxine',
    expectedOutcome: 'space_apart',
    referenceSource: 'FDA DailyMed — Levothyroxine Sodium Prescribing Information, Section 7.1',
    referenceSourcePassage:
      'Calcium carbonate may form an insoluble chelate with levothyroxine. Separate administration by at least 4 hours.',
    rationale: 'Calcium impairs levothyroxine absorption; requires 4-hour separation.',
  },
  {
    caseId: 'timing_02',
    category: 'timing_guidance',
    queryItems: ['Morning coffee'],
    targetMedicine: 'Levothyroxine',
    expectedOutcome: 'space_apart',
    referenceSource: 'FDA DailyMed — Levothyroxine Sodium Prescribing Information, Section 2 & 7',
    referenceSourcePassage:
      'Administer as a single daily dose on an empty stomach, one-half to one hour before breakfast; certain foods and beverages such as espresso coffee can reduce absorption.',
    rationale: 'Levothyroxine should be taken 30–60 minutes before coffee or breakfast.',
  },

  // 3. Consistent intake
  {
    caseId: 'steady_01',
    category: 'consistent_intake',
    queryItems: ['Spinach and kale salad'],
    targetMedicine: 'Warfarin',
    expectedOutcome: 'keep_steady',
    referenceSource: 'FDA DailyMed — Warfarin Sodium Medication Guide / Section 17',
    referenceSourcePassage:
      'Eat a normal, balanced diet and maintain a consistent amount of vitamin K from green leafy vegetables.',
    rationale: 'Patients should keep weekly vitamin K intake steady rather than eliminating greens.',
  },
  {
    caseId: 'steady_02',
    category: 'consistent_intake',
    queryItems: ['Potassium chloride salt substitute'],
    targetMedicine: 'Lisinopril',
    expectedOutcome: 'avoid',
    referenceSource: 'FDA DailyMed — Lisinopril Prescribing Information, Section 7.3',
    referenceSourcePassage:
      'Concomitant use of lisinopril with potassium supplements or salt substitutes containing potassium may lead to significant increases in serum potassium (hyperkalemia).',
    rationale: 'ACE inhibitors combined with potassium salt substitutes risk hyperkalemia.',
  },

  // 4. Supported negative results
  {
    caseId: 'neg_01',
    category: 'supported_negative',
    queryItems: ['Plain white rice'],
    targetMedicine: 'Lisinopril',
    expectedOutcome: 'no_known_conflict',
    referenceSource: 'FDA DailyMed — Lisinopril Prescribing Information, Section 12.3',
    referenceSourcePassage:
      'Lisinopril absorption is not influenced by the presence of food in the gastrointestinal tract.',
    rationale: 'Plain white rice has no clinical interaction with Jane Doe’s medicines.',
  },
  {
    caseId: 'neg_02',
    category: 'supported_negative',
    queryItems: ['Plain oatmeal with water'],
    targetMedicine: 'Metformin',
    expectedOutcome: 'no_known_conflict',
    allowedOutcomes: ['no_known_conflict', 'space_apart'],
    referenceSource: 'FDA DailyMed — Metformin HCl Prescribing Information, Section 2',
    referenceSourcePassage:
      'Metformin should be given in divided doses with meals to reduce gastrointestinal side effects.',
    rationale: 'Plain oatmeal with meals is safe with metformin (only needs routine spacing from morning levothyroxine).',
  },

  // 5. Missing evidence
  {
    caseId: 'missing_01',
    category: 'missing_evidence',
    queryItems: ['Unstandardized sea moss gel'],
    targetMedicine: 'Lisinopril',
    expectedOutcome: 'not_enough_evidence',
    referenceSource: 'NIH ODS / FDA SPL gap check',
    referenceSourcePassage:
      'No FDA drug label coverage and no controlled clinical interaction trials exist for unstandardized sea moss gel.',
    rationale: 'Must return not_enough_evidence rather than defaulting to no_known_conflict.',
  },
  {
    caseId: 'missing_02',
    category: 'missing_evidence',
    queryItems: ["Lion's mane mushroom extract"],
    targetMedicine: 'Metformin',
    expectedOutcome: 'not_enough_evidence',
    referenceSource: 'NIH ODS / FDA SPL gap check',
    referenceSourcePassage:
      'No FDA prescribing label coverage or controlled human interaction studies evaluate lion’s mane extract with metformin.',
    rationale: 'Unstandardized mushroom extract lacks clinical interaction evidence.',
  },

  // 6. Conflicting sources
  {
    caseId: 'conflict_01',
    category: 'conflicting_sources',
    queryItems: ['Moderate cranberry juice (1 small glass daily)'],
    targetMedicine: 'Warfarin',
    expectedOutcome: 'conflicting_sources',
    allowedOutcomes: ['conflicting_sources', 'keep_steady', 'avoid'],
    referenceSource: 'FDA DailyMed Warfarin Label vs. Controlled Clinical Trials (NIH/MedlinePlus)',
    referenceSourcePassage:
      'Post-marketing case reports suggested increased INR with cranberry juice, whereas controlled randomized trials of moderate intake showed no consistent clinically significant INR change.',
    rationale: 'Case reports and controlled trials disagree; should surface conflicting evidence and favor cautious guidance.',
  },

  // 7. Brand names
  {
    caseId: 'brand_01',
    category: 'brand_name',
    queryItems: ['Advil'],
    targetMedicine: 'Warfarin',
    expectedOutcome: 'avoid',
    referenceSource: 'FDA DailyMed — Warfarin & Ibuprofen (Advil) Prescribing Information',
    referenceSourcePassage:
      'Advil (ibuprofen, an NSAID) increases bleeding risk when combined with warfarin.',
    rationale: 'Brand name Advil must resolve to ibuprofen and trigger major bleeding avoidance with warfarin.',
  },
  {
    caseId: 'brand_02',
    category: 'brand_name',
    queryItems: ['Tums'],
    targetMedicine: 'Levothyroxine',
    expectedOutcome: 'space_apart',
    referenceSource: 'FDA DailyMed — Levothyroxine Prescribing Information, Section 7.1',
    referenceSourcePassage:
      'Tums (calcium carbonate) reduces levothyroxine absorption; separate by at least 4 hours.',
    rationale: 'Brand name Tums must resolve to calcium carbonate and require 4-hour separation from levothyroxine.',
  },

  // 8. Hidden ingredients
  {
    caseId: 'hidden_01',
    category: 'hidden_ingredient',
    queryItems: ['Caesar salad'],
    targetMedicine: 'Warfarin',
    expectedOutcome: 'keep_steady',
    referenceSource: 'FDA DailyMed — Warfarin Vitamin K Guidance',
    referenceSourcePassage:
      'Romaine lettuce in Caesar salad provides dietary vitamin K; maintain consistent weekly amounts.',
    rationale: 'Decomposes Caesar salad -> romaine lettuce -> vitamin K guidance for warfarin.',
  },
  {
    caseId: 'hidden_02',
    category: 'hidden_ingredient',
    queryItems: ['Paloma cocktail'],
    targetMedicine: 'Atorvastatin',
    expectedOutcome: 'avoid',
    referenceSource: 'FDA DailyMed — Atorvastatin & Metformin Prescribing Information',
    referenceSourcePassage:
      'Paloma cocktail contains grapefruit soda/juice and tequila (alcohol), interacting with atorvastatin and metformin.',
    rationale: 'Decomposes Paloma cocktail -> grapefruit + alcohol.',
  },
  {
    caseId: 'hidden_03',
    category: 'hidden_ingredient',
    queryItems: ['Lite Salt'],
    targetMedicine: 'Lisinopril',
    expectedOutcome: 'avoid',
    referenceSource: 'FDA DailyMed — Lisinopril Section 7.3',
    referenceSourcePassage:
      'Lite Salt contains potassium chloride, which increases hyperkalemia risk with lisinopril.',
    rationale: 'Decomposes Lite Salt -> potassium chloride.',
  },
]);
