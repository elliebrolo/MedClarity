import { Type } from '@google/genai';
import {
  INTERACTION_ICON_CATEGORIES,
  resolveInteractionIconCategory,
} from '../shared/interactionIcons.ts';
import type {
  CheckerOutcome,
  InteractionAnalysisResult,
  InteractionFinding,
  InteractionIconCategory,
  PairwiseMatrixCell,
  SourceCitation,
} from '../shared/types.ts';
import { GEMINI_MODEL, getGeminiClient, withTransientRetry } from './gemini.ts';
import {
  BRAND_TO_GENERIC_MAP,
  extractRelevantFdaExcerpt,
  fetchOpenFdaLabel,
  isAllowedClinicalUrl,
  resolveDrugSearchTerm,
  verifyQuoteInSourceText,
  type FdaLabelSnippet,
} from './openfda.ts';

const OUTCOME_PRIORITY: Record<CheckerOutcome, number> = {
  avoid: 6,
  space_apart: 5,
  keep_steady: 4,
  conflicting_sources: 3,
  not_enough_evidence: 2,
  no_known_conflict: 1,
};

export const OUTCOME_SHORT_LABEL: Record<CheckerOutcome, string> = {
  avoid: 'Avoid together',
  space_apart: 'Space apart',
  keep_steady: 'Keep steady',
  conflicting_sources: 'Conflicting sources',
  not_enough_evidence: 'Not enough evidence',
  no_known_conflict: 'No known conflict',
};

const UNSTANDARDIZED_SUPPLEMENT_PATTERNS = [
  /sea\s*moss/i,
  /lion'?s\s*mane/i,
  /cordyceps/i,
  /reishi/i,
  /chaga/i,
  /shilajit/i,
  /tongkat/i,
  /turkey\s*tail/i,
  /kava/i,
  /kratom/i,
  /nootropic/i,
  /proprietary\s*blend/i,
  /unstandardized/i,
];

interface SafetyFloorRule {
  drugPattern: RegExp;
  itemPattern: RegExp;
  minimumOutcome: CheckerOutcome;
  iconCategory: InteractionIconCategory;
  fdaKeywords: string[];
  fallbackHeadline: string;
  fallbackAction: string;
  fallbackTiming: string;
  fallbackReason: string;
}

/**
 * Deterministic FDA safety floor rules derived directly from official FDA prescribing
 * information. Guarantees major known interactions can never be erroneously returned as
 * 'no_known_conflict' or 'not_enough_evidence' when retrieved FDA labels confirm the warning.
 */
const FDA_SAFETY_FLOOR_RULES: SafetyFloorRule[] = [
  {
    drugPattern: /atorvastatin|lipitor|simvastatin|zocor/i,
    itemPattern: /grapefruit|paloma/i,
    minimumOutcome: 'avoid',
    iconCategory: 'avoid-grapefruit',
    fdaKeywords: ['grapefruit', 'cyp3a4', 'myopathy'],
    fallbackHeadline: 'Avoid grapefruit juice with your cholesterol pill',
    fallbackAction:
      'Skip grapefruit juice and grapefruit drinks like a Paloma while taking this medicine. Choose orange or apple juice instead.',
    fallbackTiming: 'Avoid together while taking this medicine.',
    fallbackReason:
      'Grapefruit blocks how your body breaks down this medicine, which raises the risk of muscle pain or injury.',
  },
  {
    drugPattern: /warfarin|coumadin|jantoven/i,
    itemPattern: /ibuprofen|advil|motrin|naproxen|aleve|nsaid/i,
    minimumOutcome: 'avoid',
    iconCategory: 'avoid-medicine',
    fdaKeywords: ['nsaid', 'nonsteroidal', 'ibuprofen', 'bleeding'],
    fallbackHeadline: 'Avoid ibuprofen with warfarin',
    fallbackAction:
      'Do not take ibuprofen or other NSAID pain relievers with warfarin unless your doctor tells you to. Ask your pharmacist about safer pain options.',
    fallbackTiming: 'Avoid combining unless approved by your prescriber.',
    fallbackReason:
      'Taking ibuprofen with warfarin raises the chance of serious stomach or internal bleeding.',
  },
  {
    drugPattern: /warfarin|coumadin|jantoven/i,
    itemPattern: /st\.?\s*john'?s?\s*wort/i,
    minimumOutcome: 'avoid',
    iconCategory: 'avoid-herbal',
    fdaKeywords: ['st. john', 'hypericum', 'inr', 'botanical'],
    fallbackHeadline: 'Avoid St. John’s wort with warfarin',
    fallbackAction:
      'Do not take St. John’s wort while on warfarin, as it can make your blood thinner much weaker.',
    fallbackTiming: 'Avoid together while taking warfarin.',
    fallbackReason:
      'St. John’s wort speeds up how your body clears warfarin, lowering your protection against blood clots.',
  },
  {
    drugPattern: /levothyroxine|synthroid|levoxyl/i,
    itemPattern: /calcium|tums|citracal|oat\s*milk|fortified/i,
    minimumOutcome: 'space_apart',
    iconCategory: 'space-dairy-calcium',
    fdaKeywords: ['calcium', '4 hours', 'absorption', 'carbonate'],
    fallbackHeadline: 'Take levothyroxine and calcium 4 hours apart',
    fallbackAction:
      'Take levothyroxine first with plain water, then wait at least 4 hours before calcium supplements or calcium-fortified drinks.',
    fallbackTiming: 'Separate by at least 4 hours.',
    fallbackReason:
      'Calcium binds to levothyroxine in your stomach so your body absorbs less thyroid medicine.',
  },
  {
    drugPattern: /levothyroxine|synthroid|levoxyl/i,
    itemPattern: /coffee|espresso|latte/i,
    minimumOutcome: 'space_apart',
    iconCategory: 'space-caffeine',
    fdaKeywords: ['empty stomach', '30 to 60', 'food', 'absorption', 'coffee'],
    fallbackHeadline: 'Wait after levothyroxine before drinking coffee',
    fallbackAction:
      'Take levothyroxine with plain water first thing in the morning, then wait 30 to 60 minutes before coffee or breakfast.',
    fallbackTiming: 'Wait 30 to 60 minutes after taking levothyroxine.',
    fallbackReason:
      'Coffee and food can lower how much thyroid medicine your body absorbs.',
  },
  {
    drugPattern: /warfarin|coumadin|jantoven/i,
    itemPattern: /spinach|kale|caesar\s*salad|romaine|collard|vitamin\s*k/i,
    minimumOutcome: 'keep_steady',
    iconCategory: 'consistent-vitamin-k',
    fdaKeywords: ['vitamin k', 'green', 'diet', 'consistent', 'inr'],
    fallbackHeadline: 'Keep vitamin K greens steady with warfarin',
    fallbackAction:
      'You do not need to avoid greens or Caesar salad, just eat about the same amount each week so your INR stays steady.',
    fallbackTiming: 'No special spacing needed; keep weekly amounts steady.',
    fallbackReason:
      'Sudden large changes in vitamin K from dark leafy greens or romaine can make warfarin work differently.',
  },
  {
    drugPattern: /lisinopril|prinivil|zestril|losartan|valsartan|enalapril/i,
    itemPattern: /salt\s*substitute|lite\s*salt|potassium\s*chloride|potassium\s*supplement/i,
    minimumOutcome: 'avoid',
    iconCategory: 'avoid-potassium-salt',
    fdaKeywords: ['potassium', 'hyperkalemia', 'salt substitute'],
    fallbackHeadline: 'Avoid potassium salt substitutes with lisinopril',
    fallbackAction:
      'Avoid "Lite Salt" and potassium salt substitutes while taking this blood pressure medicine unless your doctor says it is safe.',
    fallbackTiming: 'Avoid combining unless approved by your prescriber.',
    fallbackReason:
      'Both this medicine and potassium salt substitutes can raise potassium levels in your blood too high.',
  },
  {
    drugPattern: /metformin|glucophage/i,
    itemPattern: /heavy\s*alcohol|binge\s*drinking|liquor|vodka|whiskey|tequila|alcohol/i,
    minimumOutcome: 'avoid',
    iconCategory: 'avoid-alcohol',
    fdaKeywords: ['alcohol', 'lactic acidosis'],
    fallbackHeadline: 'Avoid heavy alcohol with metformin',
    fallbackAction:
      'Avoid heavy or binge drinking while taking metformin. Ask your doctor if small amounts of alcohol are safe for you.',
    fallbackTiming: 'Avoid heavy drinking while taking metformin.',
    fallbackReason:
      'Heavy alcohol increases the risk of lactic acidosis, a rare but serious buildup of acid in the blood.',
  },
];

export interface GuardrailInput {
  activeMedications: string[];
  queryItems: string[];
  rawResult: InteractionAnalysisResult;
  fdaSnippets: Map<string, FdaLabelSnippet>;
  groundingSources: Array<{ title: string; url: string; snippet: string }>;
}

/**
 * Deterministic verification & clinical safety guardrails.
 * Tested independently offline in Suite A without live LLM calls.
 */
export function applyCheckerGuardrails(input: GuardrailInput): InteractionAnalysisResult {
  const { activeMedications, queryItems, rawResult, fdaSnippets, groundingSources } = input;
  const verifiedGroundUrls = new Set(
    groundingSources.filter((g) => isAllowedClinicalUrl(g.url)).map((g) => g.url)
  );
  const fdaSnippetList = Array.from(fdaSnippets.values());

  const findSnippetForName = (name: string): FdaLabelSnippet | undefined => {
    const resolved = resolveDrugSearchTerm(name);
    const exact = fdaSnippets.get(resolved) ?? fdaSnippets.get(name.toLowerCase().trim());
    if (exact) return exact;
    return fdaSnippetList.find(
      (s) =>
        s.resolvedGeneric.toLowerCase().includes(resolved) ||
        resolved.includes(s.resolvedGeneric.toLowerCase()) ||
        s.queryTerm.toLowerCase() === name.toLowerCase()
    );
  };

  const sanitizedFindings: InteractionFinding[] = (rawResult.findings ?? []).map((f, idx) => {
    const medSnippet = findSnippetForName(f.itemA) ?? findSnippetForName(f.itemB);
    const otherItem = medSnippet && findSnippetForName(f.itemA) ? f.itemB : f.itemA;

    // 1. Validate & ground every citation URL and verbatim excerpt
    const verifiedSources: SourceCitation[] = [];
    for (const src of f.sources ?? []) {
      const urlOk = isAllowedClinicalUrl(src.url);
      const isFromRetrievedFda =
        medSnippet && (src.url === medSnippet.dailymedUrl || src.url.includes(medSnippet.setId));
      const isFromGrounding = verifiedGroundUrls.has(src.url);

      if (!urlOk || (!isFromRetrievedFda && !isFromGrounding)) {
        continue; // Drop unverified / hallucinated URLs
      }

      if (isFromRetrievedFda && medSnippet) {
        const quoteValid = verifyQuoteInSourceText(src.excerpt ?? '', medSnippet.combinedRawText);
        if (quoteValid) {
          verifiedSources.push({
            title: src.title || `FDA label: ${medSnippet.resolvedGeneric}`,
            url: medSnippet.dailymedUrl,
            publisher: 'FDA DailyMed',
            excerpt: src.excerpt.trim(),
            section: src.section || 'FDA Prescribing Information',
            verified: true,
          });
        } else {
          // Strip fabricated quote and attach a genuine excerpt from the retrieved FDA label
          const extracted = extractRelevantFdaExcerpt(medSnippet, [
            otherItem,
            f.itemA,
            f.itemB,
            'food',
            'grapefruit',
            'calcium',
            'vitamin k',
            'potassium',
            'alcohol',
          ]);
          if (extracted.excerpt) {
            verifiedSources.push({
              title: `FDA label: ${medSnippet.resolvedGeneric}`,
              url: medSnippet.dailymedUrl,
              publisher: 'FDA DailyMed',
              excerpt: extracted.excerpt,
              section: extracted.section,
              verified: true,
            });
          }
        }
      } else if (isFromGrounding) {
        const matchedGround = groundingSources.find((g) => g.url === src.url);
        verifiedSources.push({
          title: matchedGround?.title || src.title || 'Verified clinical source',
          url: src.url,
          publisher: new URL(src.url).hostname.replace(/^www\./, ''),
          excerpt: (matchedGround?.snippet || src.excerpt || '').trim(),
          section: src.section,
          verified: true,
        });
      }
    }

    // If model forgot to attach the retrieved FDA label source for a covered medicine, attach it directly
    if (verifiedSources.length === 0 && medSnippet && medSnippet.combinedRawText.length > 40) {
      const extracted = extractRelevantFdaExcerpt(medSnippet, [otherItem, 'food', 'diet']);
      if (extracted.excerpt) {
        verifiedSources.push({
          title: `FDA label: ${medSnippet.resolvedGeneric}`,
          url: medSnippet.dailymedUrl,
          publisher: 'FDA DailyMed',
          excerpt: extracted.excerpt,
          section: extracted.section,
          verified: true,
        });
      }
    }

    let outcome: CheckerOutcome = f.outcome;
    let iconCategory: InteractionIconCategory | undefined = f.iconCategory;
    let headline = f.headline;
    let action = f.action;
    let shortReason = f.shortReason;
    let whenToTakeIt = f.whenToTakeIt || 'Follow your pharmacy schedule.';
    let certaintyNote = f.certaintyNote || '';

    // 2. Downgrade unsupported 'no_known_conflict' to 'not_enough_evidence'
    const isUnstandardized =
      UNSTANDARDIZED_SUPPLEMENT_PATTERNS.some((re) => re.test(f.itemA) || re.test(f.itemB));
    if (outcome === 'no_known_conflict' && (verifiedSources.length === 0 || isUnstandardized)) {
      outcome = 'not_enough_evidence';
      iconCategory = 'neutral-unknown';
      headline = `Not enough evidence for ${f.itemA} and ${f.itemB}`;
      action =
        'There is not enough reliable clinical evidence to confirm this combination is safe. Ask your pharmacist before taking them together.';
      whenToTakeIt = 'Check with your pharmacist before combining.';
      shortReason = isUnstandardized
        ? 'Unstandardized herbal and mushroom supplements are rarely tested in clinical interaction studies.'
        : 'No verified FDA label or clinical interaction source was retrieved to confirm safety.';
      certaintyNote =
        'Evidence is missing or incomplete. Clear absence of proof is not proof of safety.';
    }

    // 3. Enforce FDA warning safety floor when retrieved FDA text confirms a known interaction
    for (const rule of FDA_SAFETY_FLOOR_RULES) {
      const pairMatches =
        (rule.drugPattern.test(f.itemA) && rule.itemPattern.test(f.itemB)) ||
        (rule.drugPattern.test(f.itemB) && rule.itemPattern.test(f.itemA));
      if (!pairMatches) continue;

      const fdaConfirms =
        medSnippet &&
        rule.fdaKeywords.some((kw) => medSnippet.combinedRawText.toLowerCase().includes(kw));

      if (
        (fdaConfirms || !medSnippet) &&
        OUTCOME_PRIORITY[outcome] < OUTCOME_PRIORITY[rule.minimumOutcome]
      ) {
        outcome = rule.minimumOutcome;
        iconCategory = rule.iconCategory;
        headline = rule.fallbackHeadline;
        action = rule.fallbackAction;
        whenToTakeIt = rule.fallbackTiming;
        shortReason = rule.fallbackReason;
        if (medSnippet) {
          const extracted = extractRelevantFdaExcerpt(medSnippet, rule.fdaKeywords);
          if (extracted.excerpt) {
            verifiedSources.unshift({
              title: `FDA label: ${medSnippet.resolvedGeneric}`,
              url: medSnippet.dailymedUrl,
              publisher: 'FDA DailyMed',
              excerpt: extracted.excerpt,
              section: extracted.section,
              verified: true,
            });
          }
        }
      } else if (outcome === rule.minimumOutcome && !iconCategory) {
        iconCategory = rule.iconCategory;
      }
    }

    const resolvedIconCategory = resolveInteractionIconCategory({
      outcome,
      iconCategory,
      itemA: f.itemA,
      itemB: f.itemB,
      headline,
      action,
      whenToTakeIt,
      shortReason,
    });

    return {
      ...f,
      id: f.id || `finding_${idx + 1}`,
      outcome,
      iconCategory: resolvedIconCategory,
      headline,
      action,
      whenToTakeIt,
      shortReason,
      certaintyNote:
        certaintyNote ||
        (verifiedSources.length > 0
          ? 'Based on retrieved FDA prescribing information and clinical guidance.'
          : 'Limited direct evidence retrieved; confirm with your pharmacist.'),
      sources: verifiedSources,
    };
  });

  // 4. Ensure no major safety-floor pair between activeMedications and queryItems was omitted completely
  for (const med of activeMedications) {
    for (const q of queryItems) {
      for (const rule of FDA_SAFETY_FLOOR_RULES) {
        const matches =
          (rule.drugPattern.test(med) && rule.itemPattern.test(q)) ||
          (rule.drugPattern.test(q) && rule.itemPattern.test(med));
        if (!matches) continue;

        const alreadyCovered = sanitizedFindings.some((f) => {
          const a = f.itemA.toLowerCase();
          const b = f.itemB.toLowerCase();
          const mLow = med.toLowerCase();
          const qLow = q.toLowerCase();
          const mGen = resolveDrugSearchTerm(med);
          return (
            ((a.includes(mLow) || a.includes(mGen)) && b.includes(qLow.split(' ')[0])) ||
            ((b.includes(mLow) || b.includes(mGen)) && a.includes(qLow.split(' ')[0]))
          );
        });

        if (!alreadyCovered) {
          const medSnippet = findSnippetForName(med);
          const sources: SourceCitation[] = [];
          if (medSnippet) {
            const extracted = extractRelevantFdaExcerpt(medSnippet, rule.fdaKeywords);
            if (extracted.excerpt) {
              sources.push({
                title: `FDA label: ${medSnippet.resolvedGeneric}`,
                url: medSnippet.dailymedUrl,
                publisher: 'FDA DailyMed',
                excerpt: extracted.excerpt,
                section: extracted.section,
                verified: true,
              });
            }
          }
          sanitizedFindings.unshift({
            id: `safety_floor_${sanitizedFindings.length + 1}`,
            itemA: med,
            itemB: q,
            outcome: rule.minimumOutcome,
            iconCategory: rule.iconCategory,
            headline: rule.fallbackHeadline,
            action: rule.fallbackAction,
            whenToTakeIt: rule.fallbackTiming,
            shortReason: rule.fallbackReason,
            certaintyNote: 'Confirmed from FDA prescribing information.',
            conflictingExcerpts: null,
            sources,
          });
        }
      }
    }
  }

  // Sort findings by clinical priority descending
  sanitizedFindings.sort(
    (a, b) => OUTCOME_PRIORITY[b.outcome] - OUTCOME_PRIORITY[a.outcome]
  );

  // Determine overall outcome
  const topFinding = sanitizedFindings[0];
  const overallOutcome: CheckerOutcome = topFinding ? topFinding.outcome : 'not_enough_evidence';

  // Build clean pairwise matrix across queryItems x activeMedications
  const pairwiseMatrix: PairwiseMatrixCell[] = [];
  for (const q of queryItems) {
    for (const med of activeMedications) {
      const mGen = resolveDrugSearchTerm(med);
      const qTok = q.toLowerCase().split(/\s+/)[0] ?? q.toLowerCase();
      const matched = sanitizedFindings.find((f) => {
        const a = f.itemA.toLowerCase();
        const b = f.itemB.toLowerCase();
        return (
          ((a.includes(med.toLowerCase()) || a.includes(mGen)) &&
            (b.includes(q.toLowerCase()) || b.includes(qTok))) ||
          ((b.includes(med.toLowerCase()) || b.includes(mGen)) &&
            (a.includes(q.toLowerCase()) || a.includes(qTok)))
        );
      });
      const cellOutcome: CheckerOutcome = matched
        ? matched.outcome
        : findSnippetForName(med) && !UNSTANDARDIZED_SUPPLEMENT_PATTERNS.some((r) => r.test(q))
        ? 'no_known_conflict'
        : 'not_enough_evidence';
      pairwiseMatrix.push({
        itemA: med,
        itemB: q,
        outcome: cellOutcome,
        shortLabel: OUTCOME_SHORT_LABEL[cellOutcome],
      });
    }
  }

  return {
    overallOutcome,
    summaryHeadline:
      topFinding?.headline || rawResult.summaryHeadline || OUTCOME_SHORT_LABEL[overallOutcome],
    summaryAction:
      topFinding?.action ||
      rawResult.summaryAction ||
      'Review these results with your pharmacist if you have questions.',
    checkedItems: queryItems,
    findings: sanitizedFindings,
    pairwiseMatrix,
    evidenceNotice:
      'Results are checked against retrieved FDA prescribing information and clinical guidance. Always confirm changes with your pharmacist or doctor.',
  };
}

export async function analyzeInteractions(params: {
  activeMedications: Array<{ name: string; genericName?: string; strength?: string }>;
  queryItems: string[];
}): Promise<InteractionAnalysisResult> {
  const medNames = params.activeMedications.map((m) => m.name);
  const queryItems = params.queryItems.map((q) => q.trim()).filter(Boolean);

  // Stage 1: Fetch official openFDA SPL labels for active medicines AND any drug/supplement names in queryItems
  const fdaLookupTerms = new Set<string>();
  for (const m of params.activeMedications) {
    fdaLookupTerms.add(m.genericName || m.name);
    fdaLookupTerms.add(m.name);
  }
  for (const q of queryItems) {
    const resolved = resolveDrugSearchTerm(q);
    if (BRAND_TO_GENERIC_MAP[resolved] || BRAND_TO_GENERIC_MAP[q.toLowerCase().trim()]) {
      fdaLookupTerms.add(q);
    } else if (q.split(/\s+/).length <= 2) {
      fdaLookupTerms.add(q);
    }
  }

  const fdaSnippets = new Map<string, FdaLabelSnippet>();
  await Promise.all(
    Array.from(fdaLookupTerms).map(async (term) => {
      const snippet = await fetchOpenFdaLabel(term);
      if (snippet) {
        fdaSnippets.set(resolveDrugSearchTerm(term), snippet);
        fdaSnippets.set(snippet.resolvedGeneric.toLowerCase(), snippet);
      }
    })
  );

  // Stage 2: Opportunistic Gemini Search Grounding (gracefully skipped if HTTP 429 quota limited)
  const groundingSources: Array<{ title: string; url: string; snippet: string }> = [];
  let groundingNotes = '';
  const ai = getGeminiClient();

  try {
    const searchRes = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `Briefly summarize verified FDA, NIH, or MedlinePlus food-drug or drug-drug interaction guidance for checking [${queryItems.join(', ')}] alongside [${medNames.join(', ')}]. Highlight any conflicting clinical studies or missing evidence.`,
      config: {
        tools: [{ googleSearch: {} }],
      },
    });
    groundingNotes = (searchRes.text ?? '').slice(0, 1500);
    const gm = searchRes.candidates?.[0]?.groundingMetadata;
    const chunks = gm?.groundingChunks ?? [];
    const supports = gm?.groundingSupports ?? [];
    chunks.forEach((chunk, idx) => {
      const web = chunk.web;
      if (!web?.uri || !isAllowedClinicalUrl(web.uri)) return;
      const relatedSupport = supports.find((s) => s.groundingChunkIndices?.includes(idx));
      groundingSources.push({
        title: web.title || 'Clinical source',
        url: web.uri,
        snippet: relatedSupport?.segment?.text || '',
      });
    });
  } catch {
    // Search grounding quota unavailable on current key; openFDA SPL retrieval remains primary evidence.
  }

  // Stage 3: Strict structured JSON synthesis using gemini-4-hydrogen
  const fdaContextBlocks = Array.from(new Set(fdaSnippets.values()))
    .map(
      (s) =>
        `=== FDA LABEL: ${s.resolvedGeneric} (Brand: ${s.resolvedBrand}) ===\nURL: ${s.dailymedUrl}\n[Drug Interactions]: ${s.sections.drugInteractions.slice(0, 1800)}\n[Dosage & Administration]: ${s.sections.dosageAndAdministration.slice(0, 900)}\n[Warnings]: ${s.sections.warningsAndCautions.slice(0, 900)}\n[Patient Counseling]: ${s.sections.patientCounseling.slice(0, 700)}`
    )
    .join('\n\n');

  const systemInstruction = `You are a careful clinical pharmacy information assistant for MedClarity.
Write in calm, professional, Grades 6-8 plain language using everyday words. Avoid medical jargon and unexplained abbreviations.
Follow these editing targets (never truncate essential medication conditions, quantities, timing gaps, or urgency):
- Result heading: up to 8 words.
- Main instruction (action): up to 30 words.
- Supporting explanation (shortReason): up to 40 words.

CRITICAL CLINICAL CLASSIFICATION RULES:
1. Resolve brand names (e.g., Lipitor = atorvastatin, Synthroid = levothyroxine, Coumadin = warfarin, Advil = ibuprofen, Tums = calcium carbonate, Glucophage = metformin) and decompose hidden ingredients in meals/drinks (e.g., Caesar salad contains romaine lettuce with vitamin K; calcium-fortified oat milk latte contains calcium and coffee; Paloma cocktail contains grapefruit juice and alcohol; Lite Salt contains potassium chloride).
2. Classify each relevant pair into EXACTLY ONE of these 6 outcomes:
   - "avoid": Clear major interaction or dangerous combination (e.g., atorvastatin + large grapefruit juice; warfarin + ibuprofen/NSAID or St. John's wort; lisinopril + potassium chloride salt substitute; metformin + heavy alcohol).
   - "space_apart": Safe if separated in time or taken with/without meals (e.g., levothyroxine + calcium 4 hours apart; levothyroxine + coffee 30-60 min apart; metformin + meal).
   - "keep_steady": Do not stop eating it, just keep weekly amounts steady (e.g., warfarin + spinach, kale, or romaine lettuce / vitamin K foods).
   - "conflicting_sources": Clinical studies and case reports disagree (e.g., warfarin + moderate cranberry juice or brewed green tea). Default to the safer practical action AND populate conflictingExcerpts with both differing views.
   - "no_known_conflict": ONLY when a retrieved FDA label covers the active medicine AND standard everyday foods/items (like plain white rice or plain banana) have no known interaction with that medicine.
   - "not_enough_evidence": ALWAYS use this for unstandardized herbal/mushroom/novel supplements (e.g., sea moss gel, lion's mane mushroom extract) or when no reliable FDA/clinical evidence exists. NEVER default missing evidence to "no_known_conflict".
3. Choose "iconCategory" strictly matching the clinical "outcome" (NEVER assign an "avoid-*" prohibition icon to "space_apart", "keep_steady", "conflicting_sources", "not_enough_evidence", or "no_known_conflict"):
   - For "avoid": "avoid-grapefruit", "avoid-alcohol", "avoid-dairy", "avoid-potassium-salt", "avoid-caffeine", "avoid-herbal", or "avoid-medicine".
   - For "space_apart": "space-caffeine" (coffee/tea spacing), "space-dairy-calcium" (dairy/calcium/mineral spacing), "space-probiotics-2h" (yogurt/probiotic 2-hour spacing), "empty-stomach" (take with water before eating), "take-with-food" (take with meals), or "space-apart-general".
   - For "keep_steady": "consistent-vitamin-k" (leafy greens / vitamin K) or "keep-steady-general".
   - For "no_known_conflict": "neutral-no-conflict" (or "take-with-food" when specifically advising taking with meals).
   - For "conflicting_sources": "neutral-conflicting".
   - For "not_enough_evidence": "neutral-unknown".
4. Citations & verbatim quotes:
   - ONLY cite URLs explicitly provided in the FDA LABEL or WEB GROUNDING sections below. Never invent URLs.
   - Copy "excerpt" verbatim from the provided FDA LABEL text below. Do not paraphrase inside quotes.
5. Cover every checked query item against each relevant medicine in the patient's active list. If a query item has a conflict with 1 medicine and no issue with others, return the conflict finding(s) first; if a query item has no conflict with any medicine (supported negative) or missing evidence, return at least one clear finding per query item.`;

  const prompt = `PATIENT ACTIVE MEDICINES:
${params.activeMedications.map((m) => `- ${m.name} ${m.strength ?? ''}`.trim()).join('\n')}

NEW ITEMS TO CHECK:
${queryItems.map((q) => `- ${q}`).join('\n')}

RETRIEVED OFFICIAL FDA LABELS:
${fdaContextBlocks || '(No FDA labels matched.)'}

${groundingNotes ? `ADDITIONAL GROUNDING NOTES:\n${groundingNotes}\nGROUNDING URLS:\n${groundingSources.map((g) => `- ${g.title}: ${g.url}`).join('\n')}` : ''}`;

  const response = await withTransientRetry(() =>
    ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            overallOutcome: {
              type: Type.STRING,
              enum: [
                'avoid',
                'space_apart',
                'keep_steady',
                'conflicting_sources',
                'no_known_conflict',
                'not_enough_evidence',
              ],
            },
            summaryHeadline: { type: Type.STRING },
            summaryAction: { type: Type.STRING },
            findings: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  itemA: { type: Type.STRING },
                  itemB: { type: Type.STRING },
                  outcome: {
                    type: Type.STRING,
                    enum: [
                      'avoid',
                      'space_apart',
                      'keep_steady',
                      'conflicting_sources',
                      'no_known_conflict',
                      'not_enough_evidence',
                    ],
                  },
                  iconCategory: {
                    type: Type.STRING,
                    enum: [...INTERACTION_ICON_CATEGORIES],
                  },
                  headline: { type: Type.STRING },
                  action: { type: Type.STRING },
                  whenToTakeIt: { type: Type.STRING },
                  shortReason: { type: Type.STRING },
                  certaintyNote: { type: Type.STRING },
                  conflictingExcerpts: {
                    type: Type.OBJECT,
                    nullable: true,
                    properties: {
                      sourceA: { type: Type.STRING },
                      excerptA: { type: Type.STRING },
                      sourceB: { type: Type.STRING },
                      excerptB: { type: Type.STRING },
                    },
                  },
                  sources: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        title: { type: Type.STRING },
                        url: { type: Type.STRING },
                        publisher: { type: Type.STRING },
                        excerpt: { type: Type.STRING },
                        section: { type: Type.STRING },
                      },
                      required: ['title', 'url', 'excerpt'],
                    },
                  },
                },
                required: [
                  'itemA',
                  'itemB',
                  'outcome',
                  'iconCategory',
                  'headline',
                  'action',
                  'whenToTakeIt',
                  'shortReason',
                  'certaintyNote',
                  'sources',
                ],
              },
            },
          },
          required: ['overallOutcome', 'summaryHeadline', 'summaryAction', 'findings'],
        },
      },
    })
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as InteractionAnalysisResult;

  return applyCheckerGuardrails({
    activeMedications: medNames,
    queryItems,
    rawResult: parsed,
    fdaSnippets,
    groundingSources,
  });
}
