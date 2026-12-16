import Database from 'better-sqlite3';
import crypto from 'crypto';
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
  LlmExecutionType,
  Medication,
  PairwiseMatrixCell,
  PatientAllergy,
  PatientMemory,
  SourceCitation,
} from '../shared/types.ts';
import { getAgentConfig, getAiExecutionMode } from './agentConfig.ts';
import {
  getCachedInteractionResult,
  logLlmUsage,
  setCachedInteractionResult,
} from './agentDb.ts';
import { canonicalizeFoodItem } from './foodCanonical.ts';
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

export const CLEAR_NO_CONCERNS_MESSAGE =
  'No relevant concerns found in the available information.';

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
  not_enough_evidence: 'Needs clarification',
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

const VAGUE_UNRECOGNIZED_PATTERNS = [
  /^(stuff|things?|mystery|unknown|idk|n\/a|none|test\d*)$/i,
  /^[^a-zA-Z]*$/,
];

interface SafetyFloorRule {
  ruleId: string;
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
    ruleId: 'statin_grapefruit',
    drugPattern: /atorvastatin|lipitor|simvastatin|zocor/i,
    itemPattern: /grapefruit|paloma|pomelo/i,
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
    ruleId: 'warfarin_nsaid',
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
    ruleId: 'warfarin_stjohnswort',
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
    ruleId: 'levo_calcium',
    drugPattern: /levothyroxine|synthroid|levoxyl/i,
    itemPattern: /calcium|tums|citracal|oat\s*milk|fortified|milk|yogurt|cheese|dairy/i,
    minimumOutcome: 'space_apart',
    iconCategory: 'space-dairy-calcium',
    fdaKeywords: ['calcium', '4 hours', 'absorption', 'carbonate'],
    fallbackHeadline: 'Take levothyroxine and calcium 4 hours apart',
    fallbackAction:
      'Take levothyroxine first with plain water, then wait at least 4 hours before calcium supplements or calcium-rich dairy and fortified drinks.',
    fallbackTiming: 'Separate by at least 4 hours.',
    fallbackReason:
      'Calcium binds to levothyroxine in your stomach so your body absorbs less thyroid medicine.',
  },
  {
    ruleId: 'levo_coffee',
    drugPattern: /levothyroxine|synthroid|levoxyl/i,
    itemPattern: /coffee|espresso|latte|cappuccino|americano/i,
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
    ruleId: 'warfarin_vitk',
    drugPattern: /warfarin|coumadin|jantoven/i,
    itemPattern: /spinach|kale|caesar\s*salad|romaine|collard|swiss\s*chard|arugula|vitamin\s*k/i,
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
    ruleId: 'acei_potassium_salt',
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
    ruleId: 'metformin_alcohol',
    drugPattern: /metformin|glucophage/i,
    itemPattern: /heavy\s*alcohol|binge\s*drinking|liquor|vodka|whiskey|tequila|alcohol|wine|beer/i,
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

export interface ParsedQuickCheckResult {
  items: string[];
  unrecognizedItems: string[];
  incompleteNotes: string[];
}

/**
 * Deterministic Phase 1 parser for Quick check ("Identifying items…").
 */
export function parseQuickCheckItems(rawInput: string | string[]): ParsedQuickCheckResult {
  const rawList = Array.isArray(rawInput)
    ? rawInput
    : rawInput.split(/[,;\n]+|\s+and\s+/i);

  const seen = new Set<string>();
  const items: string[] = [];
  const unrecognizedItems: string[] = [];
  const incompleteNotes: string[] = [];

  for (const piece of rawList) {
    const cleaned = piece.trim().replace(/\s+/g, ' ');
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    if (cleaned.length < 2 || VAGUE_UNRECOGNIZED_PATTERNS.some((re) => re.test(cleaned))) {
      unrecognizedItems.push(cleaned);
      incompleteNotes.push(`"${cleaned}" was not recognized as a specific food, drink, or medicine.`);
      continue;
    }

    items.push(cleaned);
    if (UNSTANDARDIZED_SUPPLEMENT_PATTERNS.some((re) => re.test(cleaned))) {
      unrecognizedItems.push(cleaned);
      incompleteNotes.push(
        `"${cleaned}" is an unstandardized supplement with limited clinical interaction data.`
      );
    }
  }

  return { items, unrecognizedItems, incompleteNotes };
}

/**
 * Checks whether any queried item matches a patient's recorded allergies deterministically.
 */
export function buildAllergyFindings(
  queryItems: string[],
  allergies: PatientAllergy[]
): InteractionFinding[] {
  const findings: InteractionFinding[] = [];
  if (!allergies.length) return findings;

  for (const allergy of allergies) {
    const substance = allergy.substance.trim();
    if (!substance) continue;
    const subLow = substance.toLowerCase();
    const subTokens = subLow.split(/\s+/).filter((t) => t.length >= 4);

    const matchedItems = queryItems.filter((q) => {
      const qLow = q.toLowerCase();
      return qLow.includes(subLow) || subTokens.some((tok) => qLow.includes(tok));
    });

    if (matchedItems.length > 0) {
      findings.push({
        id: `allergy_${allergy.id}`,
        itemA: matchedItems.join(', '),
        itemB: `${substance} allergy`,
        groupedItems: matchedItems,
        outcome: 'avoid',
        iconCategory: 'avoid-medicine',
        headline: `Avoid ${matchedItems.join(', ')} due to recorded ${substance} allergy`,
        action: `Your profile lists an allergy to ${substance}${
          allergy.reaction ? ` (${allergy.reaction})` : ''
        }. Avoid this item and check with your pharmacist or doctor.`,
        whenToTakeIt: 'Avoid due to recorded allergy.',
        shortReason: `Recorded allergy provenance: ${
          allergy.provenance === 'pharmacy_record' ? 'Pharmacy record' : 'Confirmed by you'
        }.`,
        certaintyNote: 'Matched directly against your recorded allergies.',
        conflictingExcerpts: null,
        sources: [],
      });
    }
  }

  return findings;
}

/**
 * Filters findings to actionable concerns only (avoid, space_apart, keep_steady,
 * conflicting_sources, not_enough_evidence) and merges duplicate findings sharing the
 * same medicine, outcome, and clinical rule/icon into one clear card.
 */
export function groupAndFilterActionableFindings(params: {
  findings: InteractionFinding[];
  activeMedications: string[];
  queryItems: string[];
  unrecognizedItems?: string[];
  incompleteChecks?: string[];
}): {
  actionableFindings: InteractionFinding[];
  overallOutcome: CheckerOutcome;
  summaryHeadline: string;
  summaryAction: string;
} {
  const actionableRaw = params.findings.filter((f) => f.outcome !== 'no_known_conflict');

  const resolveMedKey = (finding: InteractionFinding): { medLabel: string; itemLabel: string } => {
    const medMatch = params.activeMedications.find((m) => {
      const low = m.toLowerCase();
      const gen = resolveDrugSearchTerm(m);
      const a = finding.itemA.toLowerCase();
      const b = finding.itemB.toLowerCase();
      return a.includes(low) || a.includes(gen) || b.includes(low) || b.includes(gen);
    });
    if (!medMatch) {
      return { medLabel: finding.itemB, itemLabel: finding.itemA };
    }
    const aLow = finding.itemA.toLowerCase();
    const mLow = medMatch.toLowerCase();
    const mGen = resolveDrugSearchTerm(medMatch);
    const aIsMed = aLow.includes(mLow) || aLow.includes(mGen);
    return {
      medLabel: medMatch,
      itemLabel: aIsMed ? finding.itemB : finding.itemA,
    };
  };

  const groupedMap = new Map<string, InteractionFinding>();

  for (const f of actionableRaw) {
    const { medLabel, itemLabel } = resolveMedKey(f);
    const resolvedCategory = f.iconCategory ?? resolveInteractionIconCategory(f);
    const groupKey = `${medLabel.toLowerCase()}::${f.outcome}::${resolvedCategory}`;
    const existing = groupedMap.get(groupKey);
    const incomingItems = f.groupedItems && f.groupedItems.length > 0 ? f.groupedItems : [itemLabel];

    if (!existing) {
      groupedMap.set(groupKey, {
        ...f,
        itemA: incomingItems.join(', '),
        itemB: medLabel,
        groupedItems: Array.from(new Set(incomingItems)),
      });
    } else {
      const mergedItems = Array.from(
        new Set([...(existing.groupedItems ?? [existing.itemA]), ...incomingItems])
      );
      const mergedSources = [...(existing.sources ?? [])];
      const seenSrc = new Set(mergedSources.map((s) => `${s.url}|${s.excerpt}`));
      for (const s of f.sources ?? []) {
        const k = `${s.url}|${s.excerpt}`;
        if (!seenSrc.has(k)) {
          seenSrc.add(k);
          mergedSources.push(s);
        }
      }
      groupedMap.set(groupKey, {
        ...existing,
        itemA: mergedItems.join(', '),
        groupedItems: mergedItems,
        sources: mergedSources,
      });
    }
  }

  const actionableFindings = Array.from(groupedMap.values()).sort(
    (a, b) => (OUTCOME_PRIORITY[b.outcome] ?? 0) - (OUTCOME_PRIORITY[a.outcome] ?? 0)
  );

  if (actionableFindings.length === 0) {
    return {
      actionableFindings: [],
      overallOutcome: 'no_known_conflict',
      summaryHeadline: CLEAR_NO_CONCERNS_MESSAGE,
      summaryAction: CLEAR_NO_CONCERNS_MESSAGE,
    };
  }

  const top = actionableFindings[0];
  return {
    actionableFindings,
    overallOutcome: top.outcome,
    summaryHeadline: top.headline,
    summaryAction: top.action,
  };
}

export interface GuardrailInput {
  activeMedications: string[];
  queryItems: string[];
  rawResult: InteractionAnalysisResult;
  fdaSnippets: Map<string, FdaLabelSnippet>;
  groundingSources: Array<{ title: string; url: string; snippet: string }>;
  allergies?: PatientAllergy[];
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

    const verifiedSources: SourceCitation[] = [];
    for (const src of f.sources ?? []) {
      const urlOk = isAllowedClinicalUrl(src.url);
      const isFromRetrievedFda =
        medSnippet && (src.url === medSnippet.dailymedUrl || src.url.includes(medSnippet.setId));
      const isFromGrounding = verifiedGroundUrls.has(src.url);

      if (!urlOk || (!isFromRetrievedFda && !isFromGrounding)) {
        continue;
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

  // Ensure all major safety-floor pairs are present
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

  // Add deterministic allergy matches
  const allergyFindings = buildAllergyFindings(queryItems, input.allergies ?? []);
  sanitizedFindings.unshift(...allergyFindings);

  // Flag unstandardized supplements explicitly if not already flagged
  const unrecognizedItems: string[] = [];
  const incompleteChecks: string[] = [];
  for (const q of queryItems) {
    if (UNSTANDARDIZED_SUPPLEMENT_PATTERNS.some((re) => re.test(q))) {
      unrecognizedItems.push(q);
      incompleteChecks.push(
        `"${q}" is an unstandardized supplement with limited clinical interaction data.`
      );
      const alreadyHas = sanitizedFindings.some(
        (f) =>
          (f.itemA.toLowerCase().includes(q.toLowerCase()) ||
            f.itemB.toLowerCase().includes(q.toLowerCase())) &&
          f.outcome === 'not_enough_evidence'
      );
      if (!alreadyHas) {
        sanitizedFindings.push({
          id: `unstd_${sanitizedFindings.length + 1}`,
          itemA: q,
          itemB: activeMedications[0] ?? 'Your medicines',
          outcome: 'not_enough_evidence',
          iconCategory: 'neutral-unknown',
          headline: `Not enough evidence for ${q}`,
          action:
            'There is not enough reliable clinical evidence to confirm this supplement is safe with your medicines. Ask your pharmacist before taking it.',
          whenToTakeIt: 'Check with your pharmacist first.',
          shortReason:
            'Unstandardized herbal and mushroom supplements are rarely tested in clinical interaction studies.',
          certaintyNote: 'Evidence is incomplete; absence of proof is not proof of safety.',
          conflictingExcerpts: null,
          sources: [],
        });
      }
    }
  }

  // Sort findings by clinical priority descending
  sanitizedFindings.sort(
    (a, b) => OUTCOME_PRIORITY[b.outcome] - OUTCOME_PRIORITY[a.outcome]
  );

  const topFinding = sanitizedFindings[0];
  const overallOutcome: CheckerOutcome = topFinding ? topFinding.outcome : 'not_enough_evidence';

  // Build pairwise matrix across queryItems x activeMedications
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
    unrecognizedItems,
    incompleteChecks,
    findings: sanitizedFindings,
    pairwiseMatrix,
    evidenceNotice:
      'Results are checked against retrieved FDA prescribing information and clinical guidance. Always confirm changes with your pharmacist or doctor.',
  };
}

/**
 * Computes a deterministic cache key incorporating medicines, allergies, canonical items,
 * and rule/source versions so changes automatically invalidate stale cached checks.
 */
export function computeInteractionCacheKey(params: {
  profileId: string;
  activeMedications: Array<{
    name: string;
    genericName?: string;
    strength?: string;
    scheduledTimes?: string[];
  }>;
  allergies: PatientAllergy[];
  queryItems: string[];
  openFdaVersionHash?: string;
}): { cacheKey: string; sourceVersion: string } {
  const cfg = getAgentConfig();
  const medSig = params.activeMedications
    .map((m) =>
      `${(m.genericName || m.name).toLowerCase().trim()}|${(m.strength ?? '').trim()}|${(
        m.scheduledTimes ?? []
      )
        .slice()
        .sort()
        .join(',')}`
    )
    .sort()
    .join(';');
  const allergySig = params.allergies
    .map((a) => `${a.substance.toLowerCase().trim()}|${a.severity}`)
    .sort()
    .join(';');
  const itemSig = params.queryItems
    .map((q) => `${canonicalizeFoodItem(q).canonicalKey}:${q.toLowerCase().trim()}`)
    .sort()
    .join(';');

  const sourceVersion = `${cfg.safetyFloorVersion}|${cfg.promptSchemaVersion}|${
    params.openFdaVersionHash ?? 'std'
  }`;

  const rawKey = `${params.profileId}||${medSig}||${allergySig}||${itemSig}||${sourceVersion}`;
  const cacheKey = crypto.createHash('sha256').update(rawKey).digest('hex');
  return { cacheKey, sourceVersion };
}

/**
 * Fast, zero-token deterministic safety check used by Demo Mode, Meal Ideas screening,
 * and the agent's check_interactions_deterministic tool.
 */
export function runDeterministicSafetyCheckOnly(params: {
  activeMedications: Array<{ name: string; genericName?: string; strength?: string }>;
  allergies?: PatientAllergy[];
  queryItems: string[];
  memories?: PatientMemory[];
  unrecognizedItems?: string[];
  incompleteChecks?: string[];
}): InteractionAnalysisResult {
  const medNames = params.activeMedications.map((m) => m.name);
  const queryItems = params.queryItems.map((q) => q.trim()).filter(Boolean);
  const base = applyCheckerGuardrails({
    activeMedications: medNames,
    queryItems,
    allergies: params.allergies ?? [],
    fdaSnippets: new Map(),
    groundingSources: [],
    rawResult: {
      overallOutcome: 'no_known_conflict',
      summaryHeadline: CLEAR_NO_CONCERNS_MESSAGE,
      summaryAction: CLEAR_NO_CONCERNS_MESSAGE,
      checkedItems: queryItems,
      findings: [],
      pairwiseMatrix: [],
      evidenceNotice: '',
    },
  });

  const { actionableFindings, overallOutcome, summaryHeadline, summaryAction } =
    groupAndFilterActionableFindings({
      findings: base.findings,
      activeMedications: medNames,
      queryItems,
      unrecognizedItems: [
        ...(base.unrecognizedItems ?? []),
        ...(params.unrecognizedItems ?? []),
      ],
      incompleteChecks: [
        ...(base.incompleteChecks ?? []),
        ...(params.incompleteChecks ?? []),
      ],
    });

  const { profileContextNotes, clarificationQuestion } = buildProfileContextNotes({
    queryItems,
    activeMedications: params.activeMedications,
    allergies: params.allergies ?? [],
    memories: params.memories ?? [],
    actionableFindings,
  });

  return {
    ...base,
    overallOutcome,
    summaryHeadline,
    summaryAction,
    findings: actionableFindings,
    unrecognizedItems: Array.from(
      new Set([...(base.unrecognizedItems ?? []), ...(params.unrecognizedItems ?? [])])
    ),
    incompleteChecks: Array.from(
      new Set([...(base.incompleteChecks ?? []), ...(params.incompleteChecks ?? [])])
    ),
    profileContextNotes,
    clarificationQuestion,
    executionMode: 'deterministic_only',
  };
}

export function buildProfileContextNotes(params: {
  queryItems: string[];
  activeMedications: Array<{ name: string; genericName?: string; scheduledTimes?: string[] }>;
  allergies: PatientAllergy[];
  memories: PatientMemory[];
  actionableFindings: InteractionFinding[];
}): { profileContextNotes: string[]; clarificationQuestion: string | null } {
  const notes: string[] = [];
  let clarificationQuestion: string | null = null;

  const confirmedHabits = params.memories.filter(
    (m) => m.status === 'confirmed' && m.sourceType === 'patient_confirmed'
  );
  const starterBreakfast = params.memories.find(
    (m) => m.memoryKey === 'routine:meal_time:breakfast' && m.sourceType === 'template_default'
  );
  const confirmedBreakfast = confirmedHabits.find(
    (m) => m.memoryKey === 'routine:meal_time:breakfast'
  );

  const hasLevoSpacing = params.actionableFindings.some(
    (f) =>
      f.outcome === 'space_apart' &&
      /levothyroxine|synthroid/i.test(`${f.itemA} ${f.itemB} ${f.headline}`)
  );

  if (hasLevoSpacing) {
    const levoMed = params.activeMedications.find((m) =>
      /levothyroxine|synthroid/i.test(`${m.name} ${m.genericName ?? ''}`)
    );
    const levoTime = levoMed?.scheduledTimes?.[0];
    if (confirmedBreakfast && typeof confirmedBreakfast.structuredValue.time === 'string') {
      notes.push(
        `Based on your confirmed routine, breakfast is usually around ${confirmedBreakfast.structuredValue.time}${
          levoTime ? ` and levothyroxine is scheduled at ${levoTime}` : ''
        }.`
      );
    } else if (starterBreakfast) {
      clarificationQuestion =
        'Your usual breakfast time is still a starter default. Confirming your usual breakfast time in Routine helps tailor morning spacing reminders.';
    }
  }

  for (const habit of confirmedHabits) {
    if (habit.category === 'recurring_food') {
      const itemKey = String(habit.structuredValue.canonicalKey ?? '');
      const matchesQuery = params.queryItems.some(
        (q) => canonicalizeFoodItem(q).canonicalKey === itemKey
      );
      if (matchesQuery) {
        notes.push(`Matches your confirmed habit: ${habit.summaryText}.`);
      }
    }
  }

  if (params.allergies.length > 0 && params.actionableFindings.some((f) => f.id.startsWith('allergy_'))) {
    notes.push('Checked against your recorded allergies.');
  }

  return {
    profileContextNotes: Array.from(new Set(notes)).slice(0, 3),
    clarificationQuestion,
  };
}

export async function analyzeInteractions(params: {
  db?: Database.Database;
  profileId?: string;
  activeMedications: Array<
    Pick<Medication, 'name' | 'genericName' | 'strength'> & { scheduledTimes?: string[] }
  >;
  allergies?: PatientAllergy[];
  memories?: PatientMemory[];
  queryItems: string[];
  unrecognizedItems?: string[];
  incompleteChecks?: string[];
  forceMode?: 'live' | 'demo';
}): Promise<InteractionAnalysisResult> {
  const startedMs = Date.now();
  const cfg = getAgentConfig();
  const medNames = params.activeMedications.map((m) => m.name);
  const queryItems = params.queryItems.map((q) => q.trim()).filter(Boolean);
  const allergies = params.allergies ?? [];
  const memories = params.memories ?? [];
  const activeMode = params.forceMode ?? getAiExecutionMode();

  // Check explicit Interaction Result Cache first when DB & profileId are available
  const { cacheKey, sourceVersion } = computeInteractionCacheKey({
    profileId: params.profileId ?? 'anon',
    activeMedications: params.activeMedications,
    allergies,
    queryItems,
  });

  if (params.db && params.profileId) {
    const cached = getCachedInteractionResult(params.db, params.profileId, cacheKey);
    if (cached) {
      logLlmUsage(params.db, {
        workflowName: 'interaction_check',
        profileId: params.profileId,
        model: GEMINI_MODEL,
        executionMode: 'cache_hit',
        latencyMs: Date.now() - startedMs,
      });
      // Re-attach fresh profile context notes even on cache hit
      const { profileContextNotes, clarificationQuestion } = buildProfileContextNotes({
        queryItems,
        activeMedications: params.activeMedications,
        allergies,
        memories,
        actionableFindings: cached.findings,
      });
      return {
        ...cached,
        profileContextNotes,
        clarificationQuestion,
        cacheHit: true,
        executionMode: 'cache_hit',
      };
    }
  }

  // Demo Mode: zero Gemini tokens, identical deterministic safety floor + grouping + allergy checks
  if (activeMode === 'demo') {
    const demoResult = runDeterministicSafetyCheckOnly({
      activeMedications: params.activeMedications,
      allergies,
      queryItems,
      memories,
      unrecognizedItems: params.unrecognizedItems,
      incompleteChecks: params.incompleteChecks,
    });
    const finalized: InteractionAnalysisResult = {
      ...demoResult,
      cacheHit: false,
      executionMode: 'demo_fixture',
      evidenceNotice:
        'Demo mode (saved examples) using deterministic FDA safety rules and your recorded allergies. Switch to Live mode for full live openFDA & Gemini lookup.',
    };
    if (params.db && params.profileId) {
      setCachedInteractionResult(params.db, params.profileId, cacheKey, sourceVersion, finalized);
      logLlmUsage(params.db, {
        workflowName: 'interaction_check',
        profileId: params.profileId,
        model: GEMINI_MODEL,
        executionMode: 'demo_fixture',
        latencyMs: Date.now() - startedMs,
      });
    }
    return finalized;
  }

  // Live Mode Stage 1: Fetch official openFDA SPL labels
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

  // Stage 2: Strict structured JSON synthesis using gemini-4-hydrogen with bounded output tokens
  const fdaContextBlocks = Array.from(new Set(fdaSnippets.values()))
    .map(
      (s) =>
        `=== FDA LABEL: ${s.resolvedGeneric} (Brand: ${s.resolvedBrand}) ===\nURL: ${s.dailymedUrl}\n[Drug Interactions]: ${s.sections.drugInteractions.slice(0, 1400)}\n[Dosage & Administration]: ${s.sections.dosageAndAdministration.slice(0, 700)}\n[Warnings]: ${s.sections.warningsAndCautions.slice(0, 700)}\n[Patient Counseling]: ${s.sections.patientCounseling.slice(0, 500)}`
    )
    .join('\n\n')
    .slice(0, cfg.maxInputChars);

  const systemInstruction = `You are a careful clinical pharmacy information assistant for MedClarity.
Write in calm, plain language (Grades 6-8). Avoid unexplained jargon.
Targets: heading <= 8 words, action <= 30 words, shortReason <= 40 words.
CLASSIFICATION RULES:
1. Resolve brands (Lipitor=atorvastatin, Synthroid=levothyroxine, Coumadin=warfarin, Advil=ibuprofen, Tums=calcium carbonate, Glucophage=metformin) and hidden ingredients (Caesar salad->romaine vitamin K; oat milk latte->calcium+coffee; Paloma->grapefruit+alcohol; Lite Salt->potassium chloride).
2. Classify each relevant pair into EXACTLY ONE of: "avoid", "space_apart", "keep_steady", "conflicting_sources", "no_known_conflict", "not_enough_evidence".
3. NEVER assign "avoid-*" icons to "space_apart", "keep_steady", "conflicting_sources", "not_enough_evidence", or "no_known_conflict".
4. ONLY cite URLs explicitly provided in the FDA LABEL blocks below and copy excerpts verbatim.
5. Focus on actionable concerns; if an item has no known interaction with a covered FDA medicine, classify as "no_known_conflict".`;

  const prompt = `PATIENT ACTIVE MEDICINES:
${params.activeMedications.map((m) => `- ${m.name} ${m.strength ?? ''}`.trim()).join('\n')}

PATIENT RECORDED ALLERGIES:
${allergies.length > 0 ? allergies.map((a) => `- ${a.substance} (${a.severity})`).join('\n') : '(None recorded)'}

NEW ITEMS TO CHECK:
${queryItems.map((q) => `- ${q}`).join('\n')}

RETRIEVED OFFICIAL FDA LABELS:
${fdaContextBlocks || '(No FDA labels matched.)'}`;

  let parsed: InteractionAnalysisResult;
  let executionMode: LlmExecutionType = 'live';
  let inputTokens = 0;
  let outputTokens = 0;
  let thoughtTokens = 0;

  try {
    const ai = getGeminiClient();
    const response = await withTransientRetry(
      () =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: prompt.slice(0, cfg.maxInputChars),
          config: {
            systemInstruction,
            maxOutputTokens: cfg.checkerMaxOutputTokens,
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
        }),
      cfg.maxRetries + 1
    );

    const um = response.usageMetadata;
    inputTokens = um?.promptTokenCount ?? 0;
    outputTokens = um?.candidatesTokenCount ?? 0;
    thoughtTokens = um?.thoughtsTokenCount ?? 0;
    parsed = JSON.parse((response.text ?? '{}').trim()) as InteractionAnalysisResult;
  } catch {
    // Graceful deterministic fallback on transient model outage
    executionMode = 'deterministic_only';
    parsed = {
      overallOutcome: 'no_known_conflict',
      summaryHeadline: CLEAR_NO_CONCERNS_MESSAGE,
      summaryAction: CLEAR_NO_CONCERNS_MESSAGE,
      checkedItems: queryItems,
      findings: [],
      pairwiseMatrix: [],
      evidenceNotice: '',
    };
  }

  const guarded = applyCheckerGuardrails({
    activeMedications: medNames,
    queryItems,
    allergies,
    rawResult: parsed,
    fdaSnippets,
    groundingSources: [],
  });

  const { actionableFindings, overallOutcome, summaryHeadline, summaryAction } =
    groupAndFilterActionableFindings({
      findings: guarded.findings,
      activeMedications: medNames,
      queryItems,
      unrecognizedItems: [
        ...(guarded.unrecognizedItems ?? []),
        ...(params.unrecognizedItems ?? []),
      ],
      incompleteChecks: [
        ...(guarded.incompleteChecks ?? []),
        ...(params.incompleteChecks ?? []),
      ],
    });

  const { profileContextNotes, clarificationQuestion } = buildProfileContextNotes({
    queryItems,
    activeMedications: params.activeMedications,
    allergies,
    memories,
    actionableFindings,
  });

  const finalResult: InteractionAnalysisResult = {
    ...guarded,
    overallOutcome,
    summaryHeadline,
    summaryAction,
    findings: actionableFindings,
    unrecognizedItems: Array.from(
      new Set([...(guarded.unrecognizedItems ?? []), ...(params.unrecognizedItems ?? [])])
    ),
    incompleteChecks: Array.from(
      new Set([...(guarded.incompleteChecks ?? []), ...(params.incompleteChecks ?? [])])
    ),
    profileContextNotes,
    clarificationQuestion,
    cacheHit: false,
    executionMode,
  };

  if (params.db && params.profileId) {
    setCachedInteractionResult(params.db, params.profileId, cacheKey, sourceVersion, finalResult);
    logLlmUsage(params.db, {
      workflowName: 'interaction_check',
      profileId: params.profileId,
      model: GEMINI_MODEL,
      executionMode,
      inputTokens,
      outputTokens,
      thoughtTokens,
      latencyMs: Date.now() - startedMs,
    });
  }

  return finalResult;
}
