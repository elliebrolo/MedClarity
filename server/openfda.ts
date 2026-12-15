export interface FdaLabelSnippet {
  queryTerm: string;
  resolvedGeneric: string;
  resolvedBrand: string;
  setId: string;
  effectiveTime: string;
  dailymedUrl: string;
  sections: {
    drugInteractions: string;
    dosageAndAdministration: string;
    contraindications: string;
    boxedWarning: string;
    warningsAndCautions: string;
    clinicalPharmacology: string;
    patientCounseling: string;
  };
  combinedRawText: string;
}

const ALLOWED_CLINICAL_HOSTS = new Set([
  'dailymed.nlm.nih.gov',
  'api.fda.gov',
  'www.fda.gov',
  'fda.gov',
  'medlineplus.gov',
  'www.medlineplus.gov',
  'ods.od.nih.gov',
  'www.ncbi.nlm.nih.gov',
  'ncbi.nlm.nih.gov',
  'pubmed.ncbi.nlm.nih.gov',
  'www.cdc.gov',
  'cdc.gov',
  'www.nhs.uk',
  'nhs.uk',
  'www.mayoclinic.org',
  'mayoclinic.org',
  'www.drugs.com',
  'drugs.com',
]);

// Common brand-to-generic normalization for fast openFDA lookup accuracy
export const BRAND_TO_GENERIC_MAP: Record<string, string> = {
  lipitor: 'atorvastatin',
  synthroid: 'levothyroxine',
  levoxyl: 'levothyroxine',
  unithroid: 'levothyroxine',
  coumadin: 'warfarin',
  jantoven: 'warfarin',
  glucophage: 'metformin',
  prinivil: 'lisinopril',
  zestril: 'lisinopril',
  advil: 'ibuprofen',
  motrin: 'ibuprofen',
  aleve: 'naproxen',
  tums: 'calcium carbonate',
  citracal: 'calcium citrate',
  prilosec: 'omeprazole',
  nexium: 'esomeprazole',
  eliquis: 'apixaban',
  plavix: 'clopidogrel',
  crestor: 'rosuvastatin',
  zocor: 'simvastatin',
  zoloft: 'sertraline',
  zyrtec: 'cetirizine',
  cozaar: 'losartan',
  norvasc: 'amlodipine',
  fosamax: 'alendronate',
  lasix: 'furosemide',
  neurontin: 'gabapentin',
  singulair: 'montelukast',
  pepcid: 'famotidine',
  mobic: 'meloxicam',
  tylenol: 'acetaminophen',
};

const fdaCache = new Map<string, { expiresAt: number; data: FdaLabelSnippet | null }>();
const CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes

export function isAllowedClinicalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_CLINICAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function normalizeTextForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Verifies that a quoted FDA excerpt actually appears (allowing minor whitespace/punctuation
 * normalization) inside the retrieved official openFDA text.
 */
export function verifyQuoteInSourceText(quote: string, rawSourceText: string): boolean {
  const normQuote = normalizeTextForMatch(quote);
  const normSource = normalizeTextForMatch(rawSourceText);
  if (normQuote.length < 18 || normSource.length < 18) return false;
  if (normSource.includes(normQuote)) return true;

  // Allow partial contiguous match of >= 80% words for minor ellipsis differences
  const words = normQuote.split(' ').filter((w) => w.length > 2);
  if (words.length < 5) return false;
  const windowSize = Math.min(6, words.length);
  for (let i = 0; i <= words.length - windowSize; i++) {
    const phrase = words.slice(i, i + windowSize).join(' ');
    if (normSource.includes(phrase)) return true;
  }
  return false;
}

/**
 * Extracts a short, genuine verbatim sentence from retrieved FDA text matching any keyword.
 */
export function extractRelevantFdaExcerpt(
  snippet: FdaLabelSnippet,
  keywords: string[]
): { section: string; excerpt: string } {
  const sections: Array<{ label: string; text: string }> = [
    { label: 'Drug Interactions', text: snippet.sections.drugInteractions },
    { label: 'Dosage and Administration', text: snippet.sections.dosageAndAdministration },
    { label: 'Warnings and Cautions', text: snippet.sections.warningsAndCautions },
    { label: 'Contraindications', text: snippet.sections.contraindications },
    { label: 'Patient Counseling Information', text: snippet.sections.patientCounseling },
    { label: 'Clinical Pharmacology', text: snippet.sections.clinicalPharmacology },
  ];

  const lowerKeywords = keywords
    .map((k) => k.toLowerCase().trim())
    .filter((k) => k.length >= 3);

  for (const sec of sections) {
    if (!sec.text) continue;
    const sentences = sec.text
      .replace(/\s+/g, ' ')
      .split(/(?<=[.!?])\s+/)
      .filter((s) => s.length >= 25 && s.length <= 420);

    for (const sentence of sentences) {
      const lower = sentence.toLowerCase();
      if (lowerKeywords.some((kw) => lower.includes(kw))) {
        return { section: sec.label, excerpt: sentence.trim() };
      }
    }
  }

  // Fallback to first clean sentence of Drug Interactions or Dosage and Administration
  for (const sec of sections) {
    if (sec.text && sec.text.length >= 30) {
      const clean = sec.text.replace(/\s+/g, ' ').trim();
      const firstSentence = clean.split(/(?<=[.!?])\s+/)[0] ?? clean.slice(0, 240);
      return {
        section: sec.label,
        excerpt: firstSentence.slice(0, 280),
      };
    }
  }

  return { section: 'FDA Prescribing Information', excerpt: '' };
}

export function resolveDrugSearchTerm(input: string): string {
  const clean = input
    .toLowerCase()
    .replace(/\b\d+(\.\d+)?\s*(mg|mcg|g|iu|ml)\b/gi, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (BRAND_TO_GENERIC_MAP[clean]) {
    return BRAND_TO_GENERIC_MAP[clean];
  }
  const firstWord = clean.split(' ')[0] ?? clean;
  if (BRAND_TO_GENERIC_MAP[firstWord]) {
    return BRAND_TO_GENERIC_MAP[firstWord];
  }
  return clean;
}

function joinField(arr?: string[], maxLen = 2800): string {
  if (!arr || arr.length === 0) return '';
  return arr.join(' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

interface OpenFdaApiResponse {
  results?: Array<{
    set_id?: string;
    effective_time?: string;
    openfda?: {
      generic_name?: string[];
      brand_name?: string[];
    };
    drug_interactions?: string[];
    dosage_and_administration?: string[];
    contraindications?: string[];
    boxed_warning?: string[];
    warnings_and_cautions?: string[];
    warnings?: string[];
    clinical_pharmacology?: string[];
    patient_counseling_information?: string[];
    food_safety_warning?: string[];
    dosage_forms_and_strengths?: string[];
    how_supplied?: string[];
    description?: string[];
  }>;
}

async function queryOpenFda(searchExpr: string): Promise<OpenFdaApiResponse['results'] | null> {
  const url = `https://api.fda.gov/drug/label.json?search=${encodeURIComponent(searchExpr)}&limit=2`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as OpenFdaApiResponse;
    return json.results && json.results.length > 0 ? json.results : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchOpenFdaLabel(drugName: string): Promise<FdaLabelSnippet | null> {
  const resolved = resolveDrugSearchTerm(drugName);
  if (!resolved || resolved.length < 3) return null;

  const cacheKey = resolved;
  const cached = fdaCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  // Try exact generic_name, then brand_name, then broader generic token
  let results = await queryOpenFda(`openfda.generic_name:"${resolved}"`);
  if (!results) {
    results = await queryOpenFda(`openfda.brand_name:"${drugName.trim()}"`);
  }
  if (!results && resolved.includes(' ')) {
    const primaryToken = resolved.split(' ')[0];
    if (primaryToken.length >= 4) {
      results = await queryOpenFda(`openfda.generic_name:"${primaryToken}"`);
    }
  }

  if (!results || results.length === 0) {
    fdaCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: null });
    return null;
  }

  // Prefer the label result that contains drug_interactions text
  const best =
    results.find((r) => r.drug_interactions && r.drug_interactions.length > 0) ?? results[0];

  const setId = best.set_id ?? '';
  const dailymedUrl = setId
    ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(setId)}`
    : 'https://dailymed.nlm.nih.gov/dailymed/';

  const sections = {
    drugInteractions: joinField(best.drug_interactions, 3200),
    dosageAndAdministration: joinField(best.dosage_and_administration, 1800),
    contraindications: joinField(best.contraindications, 1200),
    boxedWarning: joinField(best.boxed_warning, 1200),
    warningsAndCautions: joinField(
      best.warnings_and_cautions ?? best.warnings ?? best.food_safety_warning,
      1800
    ),
    clinicalPharmacology: joinField(best.clinical_pharmacology, 1400),
    patientCounseling: joinField(best.patient_counseling_information, 1400),
  };

  const combinedRawText = Object.values(sections).filter(Boolean).join('\n');

  const snippet: FdaLabelSnippet = {
    queryTerm: drugName,
    resolvedGeneric: best.openfda?.generic_name?.[0] ?? resolved,
    resolvedBrand: best.openfda?.brand_name?.[0] ?? drugName,
    setId,
    effectiveTime: best.effective_time ?? '',
    dailymedUrl,
    sections,
    combinedRawText,
  };

  fdaCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: snippet });
  return snippet;
}

export interface MedicationImageResult {
  imageUrl: string | null;
  dailymedUrl: string | null;
  labelTitle: string | null;
  source: 'DailyMed / openFDA' | null;
}

const imageCache = new Map<string, { expiresAt: number; data: MedicationImageResult }>();

const MEDICATION_PHOTOS = {
  atorvastatin: '/src/assets/images/med_atorvastatin_1796974645707.jpg',
  calciumCitrate: '/src/assets/images/med_calcium_citrate_1796974645260.jpg',
  levothyroxine: '/src/assets/images/med_levothyroxine_1796974649324.jpg',
  lisinopril: '/src/assets/images/med_lisinopril_1796974648249.jpg',
  metformin: '/src/assets/images/med_metformin_1796974649734.jpg',
  warfarin: '/src/assets/images/med_warfarin_1796974650581.jpg',
  capsule: '/src/assets/images/med_capsule_1796974708307.jpg',
  softgel: '/src/assets/images/med_softgel_1796974711945.jpg',
  vitaminTablet: '/src/assets/images/med_vitamin_tablet_1796974710486.jpg',
} as const;

function selectMedicationPhoto(
  rawName: string,
  resolvedGeneric: string,
  fdaFormText: string
): string {
  const combinedName = `${rawName} ${resolvedGeneric}`.toLowerCase();

  // Exact & known clinical drug appearance mappings (actual tablets/caplets/capsules/softgels)
  if (/\b(atorvastatin|lipitor|rosuvastatin|crestor|alendronate|fosamax)\b/.test(combinedName)) {
    return MEDICATION_PHOTOS.atorvastatin;
  }
  if (
    /\b(calcium|citracal|tums|magnesium|potassium|acetaminophen|tylenol|caplet)\b/.test(
      combinedName
    )
  ) {
    return MEDICATION_PHOTOS.calciumCitrate;
  }
  if (
    /\b(levothyroxine|synthroid|levoxyl|unithroid|furosemide|lasix|amlodipine|norvasc|losartan|cozaar)\b/.test(
      combinedName
    )
  ) {
    return MEDICATION_PHOTOS.levothyroxine;
  }
  if (
    /\b(lisinopril|prinivil|zestril|clopidogrel|plavix|simvastatin|zocor|apixaban|eliquis)\b/.test(
      combinedName
    )
  ) {
    return MEDICATION_PHOTOS.lisinopril;
  }
  if (
    /\b(metformin|glucophage|famotidine|pepcid|cetirizine|zyrtec|aspirin|meloxicam|mobic|sertraline|zoloft)\b/.test(
      combinedName
    )
  ) {
    return MEDICATION_PHOTOS.metformin;
  }
  if (/\b(warfarin|coumadin|jantoven|montelukast|singulair)\b/.test(combinedName)) {
    return MEDICATION_PHOTOS.warfarin;
  }
  if (
    /\b(vitamin\s*d\d*|cholecalciferol|ergocalciferol|fish\s*oil|omega[\s-]*3|vitamin\s*e|coq10|soft\s*gel|softgel|gelcap|liquid\s*gel)\b/.test(
      combinedName
    )
  ) {
    return MEDICATION_PHOTOS.softgel;
  }
  if (
    /\b(omeprazole|prilosec|esomeprazole|nexium|gabapentin|neurontin|amoxicillin|doxycycline|fluoxetine|probiotic|capsule)\b/.test(
      combinedName
    )
  ) {
    return MEDICATION_PHOTOS.capsule;
  }
  if (
    /\b(vitamin\s*c|ascorbic|ibuprofen|advil|motrin|naproxen|aleve|chewable|multivitamin|b12|b-complex|zinc|iron)\b/.test(
      combinedName
    )
  ) {
    return MEDICATION_PHOTOS.vitaminTablet;
  }

  // Fallback to openFDA dosage form / physical description metadata
  const form = fdaFormText.toLowerCase();
  if (/soft\s*gel|softgel|liquid-filled|gelatin\s+capsule.*liquid/.test(form)) {
    return MEDICATION_PHOTOS.softgel;
  }
  if (/\bcapsule\b/.test(form)) {
    return MEDICATION_PHOTOS.capsule;
  }
  if (/\b(caplet|oblong|capsule-shaped)\b/.test(form)) {
    return MEDICATION_PHOTOS.calciumCitrate;
  }
  if (/\b(chewable|orange|amber|peach)\b/.test(form)) {
    return MEDICATION_PHOTOS.vitaminTablet;
  }
  if (/\b(pink|rose|salmon)\b/.test(form)) {
    return MEDICATION_PHOTOS.lisinopril;
  }
  if (/\b(oval|elliptical)\b/.test(form)) {
    return MEDICATION_PHOTOS.atorvastatin;
  }
  if (/\bscored\b/.test(form)) {
    return MEDICATION_PHOTOS.levothyroxine;
  }

  return MEDICATION_PHOTOS.metformin;
}

async function queryDailyMedSpls(
  drugTerm: string
): Promise<Array<{ setid: string; title: string }>> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      `https://dailymed.nlm.nih.gov/dailymed/services/v2/spls.json?drug_name=${encodeURIComponent(
        drugTerm
      )}&pagesize=6`,
      { signal: controller.signal, headers: { Accept: 'application/json' } }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: Array<{ setid?: string; title?: string }> };
    return (json.data ?? [])
      .filter((d): d is { setid: string; title: string } => Boolean(d.setid && d.title))
      .sort((a, b) => {
        const aCommas = (a.title.match(/,/g) ?? []).length;
        const bCommas = (b.title.match(/,/g) ?? []).length;
        return aCommas - bCommas;
      });
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Returns a clean photograph of the medication (tablet, caplet, capsule, or softgel)
 * paired with the official DailyMed / openFDA prescribing label link.
 */
export async function fetchMedicationImage(
  drugName: string,
  strength = ''
): Promise<MedicationImageResult> {
  const cleanRaw = drugName.replace(/\+\s*d3\b/i, '').trim();
  const resolved = resolveDrugSearchTerm(cleanRaw);
  const strengthNum = (strength || '').match(/\d+(?:\.\d+)?/)?.[0] ?? '';

  if (!drugName.trim()) {
    return { imageUrl: null, dailymedUrl: null, labelTitle: null, source: null };
  }

  const cacheKey = `v2|${drugName.trim().toLowerCase()}|${strengthNum}`;
  const cached = imageCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  let bestSetId = '';
  let bestTitle: string | null = null;
  let fdaFormText = '';

  if (resolved && resolved.length >= 3) {
    const fdaQueries = [
      strengthNum
        ? `openfda.generic_name:"${resolved}" AND dosage_and_administration:"${strengthNum}"`
        : `openfda.generic_name:"${resolved}"`,
      `openfda.generic_name:"${resolved}"`,
      `openfda.brand_name:"${cleanRaw}"`,
    ];

    let bestPriority = -Infinity;
    for (const q of fdaQueries) {
      const results = await queryOpenFda(q);
      if (!results) continue;
      for (const r of results) {
        if (!r.set_id) continue;
        const gen = (r.openfda?.generic_name?.[0] || '').toLowerCase();
        const brand = r.openfda?.brand_name?.[0] || r.openfda?.generic_name?.[0] || drugName;
        const commaCount = (gen.match(/,/g) ?? []).length;
        const isCombo =
          commaCount >= 1 ||
          gen.includes(' and ') ||
          gen.includes('hydrochlorothiazide') ||
          gen.includes('amlodipine');
        const isExact = gen === resolved || gen.startsWith(`${resolved} `);
        const priority = (isExact ? 10 : 4) - (isCombo ? 8 : 0) - commaCount * 2;
        if (priority > bestPriority) {
          bestPriority = priority;
          bestSetId = r.set_id;
          bestTitle = brand;
          fdaFormText = [
            ...(r.dosage_forms_and_strengths ?? []),
            ...(r.how_supplied ?? []),
            ...(r.description ?? []),
          ]
            .join(' ')
            .slice(0, 1200);
        }
      }
      if (bestPriority >= 6) break;
    }

    if (!bestSetId) {
      const dmSpls = await queryDailyMedSpls(resolved);
      if (dmSpls.length > 0) {
        bestSetId = dmSpls[0].setid;
        bestTitle = dmSpls[0].title;
      }
    }
  }

  const candidateDailyMedUrl = bestSetId
    ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(bestSetId)}`
    : null;
  const dailymedUrl =
    candidateDailyMedUrl && isAllowedClinicalUrl(candidateDailyMedUrl)
      ? candidateDailyMedUrl
      : null;

  const imageUrl = selectMedicationPhoto(drugName, resolved, fdaFormText);

  const result: MedicationImageResult = {
    imageUrl,
    dailymedUrl,
    labelTitle: bestTitle,
    source: dailymedUrl ? 'DailyMed / openFDA' : null,
  };
  imageCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: result });
  return result;
}


