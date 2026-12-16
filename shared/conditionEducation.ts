import type {
  ConditionEducationInfo,
  ConditionEducationQa,
  ConsultationNote,
  Medication,
} from './types.ts';

interface CatalogEntry {
  matchPatterns: RegExp[];
  briefExplanation: string;
  sourceLabel: string;
  sourceUrl: string;
  learnMoreQas: ConditionEducationQa[];
  medKeywords: RegExp[];
}

const CONDITION_EDUCATION_CATALOG: CatalogEntry[] = [
  {
    matchPatterns: [/hypothyroid/i],
    briefExplanation:
      'Hypothyroidism happens when the thyroid gland makes less thyroid hormone than your body needs, which can slow energy levels and metabolism.',
    sourceLabel: 'NIH MedlinePlus',
    sourceUrl: 'https://medlineplus.gov/hypothyroidism.html',
    medKeywords: [/levothyroxine|synthroid|levoxyl|thyroid/i],
    learnMoreQas: [
      {
        question: 'Why does timing matter for thyroid medicine?',
        answer:
          'Food, coffee, calcium, and iron can reduce how much thyroid hormone your stomach absorbs. Taking it on an empty stomach with water helps keep hormone levels steady.',
        sourceLabel: 'NIH MedlinePlus',
        sourceUrl: 'https://medlineplus.gov/druginfo/meds/a682461.html',
      },
      {
        question: 'How is hypothyroidism monitored over time?',
        answer:
          'Clinicians check simple blood tests such as TSH periodically to confirm your daily dose is keeping your thyroid levels in the target range.',
        sourceLabel: 'NIH MedlinePlus',
        sourceUrl: 'https://medlineplus.gov/hypothyroidism.html',
      },
    ],
  },
  {
    matchPatterns: [/type\s*2\s*diabet|diabet/i],
    briefExplanation:
      'Type 2 diabetes affects how your body moves sugar from the bloodstream into cells for energy, causing blood glucose levels to rise without daily management.',
    sourceLabel: 'CDC',
    sourceUrl: 'https://www.cdc.gov/diabetes/about/about-type-2-diabetes.html',
    medKeywords: [/metformin|glucophage|insulin|glipizide|empagliflozin|semaglutide|blood sugar|diabet/i],
    learnMoreQas: [
      {
        question: 'Why are some diabetes pills taken with meals?',
        answer:
          'Taking medicines such as metformin with meals helps reduce stomach upset and pairs the medicine with everyday meal routines.',
        sourceLabel: 'NIH MedlinePlus',
        sourceUrl: 'https://medlineplus.gov/druginfo/meds/a696005.html',
      },
      {
        question: 'What everyday habits support steady blood sugar?',
        answer:
          'Consistent meal timing, balanced fiber and protein, regular movement, and taking prescribed medicines as scheduled help keep blood sugar steadier.',
        sourceLabel: 'CDC',
        sourceUrl: 'https://www.cdc.gov/diabetes/living-with/index.html',
      },
    ],
  },
  {
    matchPatterns: [/high blood pressure|hypertension/i],
    briefExplanation:
      'High blood pressure means the force of blood pushing against artery walls stays elevated over time, making the heart and blood vessels work harder.',
    sourceLabel: 'NIH MedlinePlus',
    sourceUrl: 'https://medlineplus.gov/highbloodpressure.html',
    medKeywords: [/lisinopril|losartan|amlodipine|hydrochlorothiazide|metoprolol|valsartan|blood pressure/i],
    learnMoreQas: [
      {
        question: 'Why do people take blood pressure medicine even when feeling fine?',
        answer:
          'High blood pressure rarely causes everyday symptoms, yet keeping it controlled daily protects your heart, kidneys, and blood vessels long term.',
        sourceLabel: 'CDC',
        sourceUrl: 'https://www.cdc.gov/high-blood-pressure/about/index.html',
      },
      {
        question: 'Why should salt substitutes be checked carefully?',
        answer:
          'Many salt substitutes contain potassium chloride, which can raise blood potassium too high when combined with certain blood pressure medicines like ACE inhibitors or ARBs.',
        sourceLabel: 'NIH MedlinePlus',
        sourceUrl: 'https://medlineplus.gov/druginfo/meds/a692051.html',
      },
    ],
  },
  {
    matchPatterns: [/atrial fibrillation|a-?fib/i],
    briefExplanation:
      'Atrial fibrillation is an irregular, sometimes rapid heartbeat in the upper chambers of the heart that can increase the risk of blood clots.',
    sourceLabel: 'NIH MedlinePlus',
    sourceUrl: 'https://medlineplus.gov/atrialfibrillation.html',
    medKeywords: [/warfarin|apixaban|rivaroxaban|eliquis|xarelto|blood clot|anticoag|inr/i],
    learnMoreQas: [
      {
        question: 'Why do some blood thinners require steady vitamin K intake?',
        answer:
          'Warfarin works by balancing vitamin K clotting pathways. Eating roughly the same amount of leafy greens each week—rather than avoiding them—helps keep INR blood tests stable.',
        sourceLabel: 'NIH MedlinePlus',
        sourceUrl: 'https://medlineplus.gov/druginfo/meds/a682277.html',
      },
      {
        question: 'Which over-the-counter pain relievers need extra caution?',
        answer:
          'NSAIDs such as ibuprofen and naproxen can raise bleeding risk when combined with blood thinners. Always ask your pharmacist before adding a new pain reliever.',
        sourceLabel: 'NIH MedlinePlus',
        sourceUrl: 'https://medlineplus.gov/bloodthinners.html',
      },
    ],
  },
  {
    matchPatterns: [/high cholesterol|hyperlipidemia|dyslipidemia/i],
    briefExplanation:
      'High cholesterol means excess LDL cholesterol circulates in the blood, where it can gradually build up inside artery walls.',
    sourceLabel: 'NIH MedlinePlus',
    sourceUrl: 'https://medlineplus.gov/cholesterol.html',
    medKeywords: [/atorvastatin|simvastatin|rosuvastatin|pravastatin|statin|cholesterol/i],
    learnMoreQas: [
      {
        question: 'Why does grapefruit matter with certain cholesterol pills?',
        answer:
          'Grapefruit juice can block an enzyme in the gut that breaks down statins such as atorvastatin and simvastatin, raising medicine levels and muscle side-effect risk.',
        sourceLabel: 'FDA',
        sourceUrl: 'https://www.fda.gov/consumers/consumer-updates/grapefruit-juice-and-some-drugs-dont-mix',
      },
      {
        question: 'What symptoms should I mention to my care team?',
        answer:
          'Let your doctor or pharmacist know if you notice new, unexplained muscle aches, tenderness, or weakness after starting or changing a cholesterol medicine.',
        sourceLabel: 'NIH MedlinePlus',
        sourceUrl: 'https://medlineplus.gov/statins.html',
      },
    ],
  },
  {
    matchPatterns: [/osteopenia|low bone density|osteoporosis/i],
    briefExplanation:
      'Low bone density (osteopenia) means bones have less mineral density than normal, making steady calcium, vitamin D, and bone-healthy habits important.',
    sourceLabel: 'NIH MedlinePlus',
    sourceUrl: 'https://medlineplus.gov/bonedensity.html',
    medKeywords: [/calcium|vitamin d|alendronate|bone/i],
    learnMoreQas: [
      {
        question: 'Can calcium supplements affect other daily medicines?',
        answer:
          'Yes. Calcium can bind to medicines such as levothyroxine and certain antibiotics in the stomach, so pharmacists often recommend spacing them several hours apart.',
        sourceLabel: 'NIH MedlinePlus',
        sourceUrl: 'https://medlineplus.gov/calcium.html',
      },
      {
        question: 'Does calcium absorb better with food?',
        answer:
          'Calcium carbonate is absorbed best with meals, while calcium citrate can be taken with or without food and is gentle on the stomach.',
        sourceLabel: 'NIH Office of Dietary Supplements',
        sourceUrl: 'https://ods.od.nih.gov/factsheets/Calcium-Consumer/',
      },
    ],
  },
  {
    matchPatterns: [/gerd|acid reflux|heartburn/i],
    briefExplanation:
      'Gastroesophageal reflux disease (GERD) occurs when stomach acid flows upward into the esophagus, causing heartburn or irritation.',
    sourceLabel: 'NIH MedlinePlus',
    sourceUrl: 'https://medlineplus.gov/gerd.html',
    medKeywords: [/omeprazole|pantoprazole|famotidine|antacid|reflux|stomach acid/i],
    learnMoreQas: [
      {
        question: 'When are acid-reducing pills usually taken?',
        answer:
          'Proton pump inhibitors such as omeprazole are commonly taken 30 to 60 minutes before a meal so they work best when stomach acid ramps up.',
        sourceLabel: 'NIH MedlinePlus',
        sourceUrl: 'https://medlineplus.gov/druginfo/meds/a693050.html',
      },
    ],
  },
  {
    matchPatterns: [/asthma|copd/i],
    briefExplanation:
      'Asthma is a long-term airway condition in which the breathing tubes can narrow and swell, causing wheezing, coughing, or shortness of breath.',
    sourceLabel: 'NIH MedlinePlus',
    sourceUrl: 'https://medlineplus.gov/asthma.html',
    medKeywords: [/albuterol|fluticasone|budesonide|inhaler|montelukast|asthma/i],
    learnMoreQas: [
      {
        question: 'What is the difference between daily controller and quick-relief inhalers?',
        answer:
          'Controller inhalers reduce airway inflammation every day, while quick-relief inhalers open tight airways quickly during symptoms.',
        sourceLabel: 'CDC',
        sourceUrl: 'https://www.cdc.gov/asthma/about/index.html',
      },
    ],
  },
  {
    matchPatterns: [/osteoarthritis|arthritis|joint pain/i],
    briefExplanation:
      'Osteoarthritis is wear of the protective cartilage cushioning joints, which can cause stiffness or aching with movement.',
    sourceLabel: 'NIH MedlinePlus',
    sourceUrl: 'https://medlineplus.gov/osteoarthritis.html',
    medKeywords: [/acetaminophen|ibuprofen|naproxen|meloxicam|celecoxib|arthritis|joint/i],
    learnMoreQas: [
      {
        question: 'Why check over-the-counter pain relievers with a pharmacist?',
        answer:
          'Pain relievers can interact with blood pressure pills, blood thinners, or kidney function, so checking first helps pick the safest everyday option.',
        sourceLabel: 'NIH MedlinePlus',
        sourceUrl: 'https://medlineplus.gov/painrelievers.html',
      },
    ],
  },
  {
    matchPatterns: [/kidney|ckd|renal/i],
    briefExplanation:
      'Chronic kidney disease means the kidneys filter waste and extra fluid more slowly than usual, making medicine and electrolyte checks important.',
    sourceLabel: 'NIH MedlinePlus',
    sourceUrl: 'https://medlineplus.gov/chronickidneydisease.html',
    medKeywords: [/lisinopril|losartan|furosemide|kidney|renal/i],
    learnMoreQas: [
      {
        question: 'Why do pharmacists review over-the-counter medicines for kidney health?',
        answer:
          'Some everyday pain relievers (like NSAIDs) and herbal supplements can put extra strain on the kidneys.',
        sourceLabel: 'CDC',
        sourceUrl: 'https://www.cdc.gov/kidney-disease/about/index.html',
      },
    ],
  },
  {
    matchPatterns: [/gout/i],
    briefExplanation:
      'Gout is a form of arthritis caused by uric acid crystals building up in a joint, leading to sudden flares of swelling and soreness.',
    sourceLabel: 'NIH MedlinePlus',
    sourceUrl: 'https://medlineplus.gov/gout.html',
    medKeywords: [/allopurinol|colchicine|febuxostat|gout/i],
    learnMoreQas: [
      {
        question: 'Why take daily uric-acid-lowering medicine between flares?',
        answer:
          'Daily preventive medicine gradually lowers uric acid levels to help stop future painful flares from starting.',
        sourceLabel: 'NIH MedlinePlus',
        sourceUrl: 'https://medlineplus.gov/gout.html',
      },
    ],
  },
  {
    matchPatterns: [/anxiety|depression|mood/i],
    briefExplanation:
      'Mood and anxiety conditions affect everyday emotional balance, sleep, and energy and are commonly supported with steady care and prescribed treatments.',
    sourceLabel: 'NIH MedlinePlus',
    sourceUrl: 'https://medlineplus.gov/mentalhealth.html',
    medKeywords: [/sertraline|escitalopram|fluoxetine|bupropion|duloxetine|venlafaxine/i],
    learnMoreQas: [
      {
        question: 'Why check herbal supplements with mood medicines?',
        answer:
          'Herbal products such as St. John’s wort can interact strongly with antidepressants and other daily prescriptions.',
        sourceLabel: 'NIH MedlinePlus',
        sourceUrl: 'https://medlineplus.gov/antidepressants.html',
      },
    ],
  },
];

/**
 * Deterministically builds sourced Condition Education cards, separating general
 * clinical education from documented personal instructions in the patient's own records.
 * Zero LLM tokens are spent rendering condition cards.
 */
export function buildConditionEducationCards(params: {
  diagnoses: string[];
  medications: Medication[];
  notes: ConsultationNote[];
  diagnosisSourceLabel?: string;
}): ConditionEducationInfo[] {
  const defaultSource = params.diagnosisSourceLabel ?? 'Pharmacy and medical record';

  return params.diagnoses.map((diagnosis) => {
    const entry = CONDITION_EDUCATION_CATALOG.find((c) =>
      c.matchPatterns.some((re) => re.test(diagnosis))
    );

    const personalInstructions: Array<{ source: string; text: string }> = [];

    // Match documented personal instructions strictly from this patient's own medicines
    const diagWords = diagnosis
      .toLowerCase()
      .replace(/[()]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4);

    for (const med of params.medications) {
      const purposeText = `${med.recordedPurpose} ${med.name} ${med.genericName}`.toLowerCase();
      const matchesCatalog = entry?.medKeywords.some((re) => re.test(purposeText)) ?? false;
      const matchesDiagWord = diagWords.some((w) => purposeText.includes(w));
      if (matchesCatalog || matchesDiagWord) {
        const instructionParts = [med.directions, med.timingNotes].filter(Boolean).join(' ');
        if (instructionParts) {
          personalInstructions.push({
            source: `${med.name}${med.strength ? ` ${med.strength}` : ''} (${
              med.provenance === 'imported_pharmacy' ? 'Pharmacy record' : 'Added by you'
            })`,
            text: instructionParts,
          });
        }
      }
    }

    // Also surface brief documented pharmacist note snippet if directly referencing the condition or matched med
    for (const note of params.notes.slice(0, 3)) {
      const combined = `${note.title} ${note.summary} ${note.fullText}`.toLowerCase();
      const matches =
        diagWords.some((w) => combined.includes(w)) ||
        (entry?.medKeywords.some((re) => re.test(combined)) ?? false);
      if (matches && personalInstructions.length < 3) {
        personalInstructions.push({
          source: `Pharmacist note (${note.noteDate})`,
          text: note.summary,
        });
      }
    }

    if (entry) {
      return {
        conditionName: diagnosis,
        diagnosisSourceLabel: defaultSource,
        briefExplanation: entry.briefExplanation,
        sourceLabel: entry.sourceLabel,
        sourceUrl: entry.sourceUrl,
        learnMoreQas: entry.learnMoreQas,
        personalInstructions: personalInstructions.slice(0, 3),
      };
    }

    return {
      conditionName: diagnosis,
      diagnosisSourceLabel: defaultSource,
      briefExplanation:
        'A recorded health condition in your profile. Review your personal care plan and medication directions with your pharmacist or doctor.',
      sourceLabel: 'NIH MedlinePlus',
      sourceUrl: 'https://medlineplus.gov/healthtopics.html',
      learnMoreQas: [
        {
          question: 'How can I prepare questions about this condition?',
          answer:
            'Keep a list of your daily medicines, supplements, and any changes in how you feel so your pharmacist or doctor can tailor guidance to you.',
          sourceLabel: 'NIH MedlinePlus',
          sourceUrl: 'https://medlineplus.gov/talkingwithyourdoctor.html',
        },
      ],
      personalInstructions: personalInstructions.slice(0, 3),
    };
  });
}
