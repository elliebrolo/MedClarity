import type {
  CheckerOutcome,
  InteractionFinding,
  InteractionIconCategory,
} from './types.ts';

export interface InteractionIconMeta {
  category: InteractionIconCategory;
  src: string;
  alt: string;
  isProhibition: boolean;
}

export const INTERACTION_ICON_CATEGORIES: readonly InteractionIconCategory[] = [
  'avoid-grapefruit',
  'avoid-alcohol',
  'avoid-dairy',
  'avoid-potassium-salt',
  'avoid-caffeine',
  'avoid-medicine',
  'avoid-herbal',
  'space-caffeine',
  'space-dairy-calcium',
  'space-probiotics-2h',
  'space-apart-general',
  'empty-stomach',
  'take-with-food',
  'consistent-vitamin-k',
  'keep-steady-general',
  'neutral-no-conflict',
  'neutral-conflicting',
  'neutral-unknown',
] as const;

export const INTERACTION_ICON_CATALOG: Record<InteractionIconCategory, InteractionIconMeta> = {
  'avoid-grapefruit': {
    category: 'avoid-grapefruit',
    src: '/assets/icons/interactions/avoid-grapefruit.svg',
    alt: 'Avoid grapefruit',
    isProhibition: true,
  },
  'avoid-alcohol': {
    category: 'avoid-alcohol',
    src: '/assets/icons/interactions/avoid-alcohol.svg',
    alt: 'Avoid alcohol',
    isProhibition: true,
  },
  'avoid-dairy': {
    category: 'avoid-dairy',
    src: '/assets/icons/interactions/avoid-dairy.svg',
    alt: 'Avoid milk and dairy',
    isProhibition: true,
  },
  'avoid-potassium-salt': {
    category: 'avoid-potassium-salt',
    src: '/assets/icons/interactions/avoid-potassium-salt.svg',
    alt: 'Avoid potassium salt substitutes',
    isProhibition: true,
  },
  'avoid-caffeine': {
    category: 'avoid-caffeine',
    src: '/assets/icons/interactions/avoid-caffeine.svg',
    alt: 'Avoid coffee and caffeine',
    isProhibition: true,
  },
  'avoid-medicine': {
    category: 'avoid-medicine',
    src: '/assets/icons/interactions/avoid-medicine.svg',
    alt: 'Avoid combining medicines',
    isProhibition: true,
  },
  'avoid-herbal': {
    category: 'avoid-herbal',
    src: '/assets/icons/interactions/avoid-herbal.svg',
    alt: 'Avoid herbal supplement',
    isProhibition: true,
  },
  'space-caffeine': {
    category: 'space-caffeine',
    src: '/assets/icons/interactions/space-caffeine.svg',
    alt: 'Space coffee or caffeine apart',
    isProhibition: false,
  },
  'space-dairy-calcium': {
    category: 'space-dairy-calcium',
    src: '/assets/icons/interactions/space-dairy-calcium.svg',
    alt: 'Space dairy or calcium apart',
    isProhibition: false,
  },
  'space-probiotics-2h': {
    category: 'space-probiotics-2h',
    src: '/assets/icons/interactions/space-probiotics-2h.svg',
    alt: 'Space yogurt or probiotics by 2 hours',
    isProhibition: false,
  },
  'space-apart-general': {
    category: 'space-apart-general',
    src: '/assets/icons/interactions/space-apart-general.svg',
    alt: 'Space doses apart',
    isProhibition: false,
  },
  'empty-stomach': {
    category: 'empty-stomach',
    src: '/assets/icons/interactions/empty-stomach.svg',
    alt: 'Take on an empty stomach with water',
    isProhibition: false,
  },
  'take-with-food': {
    category: 'take-with-food',
    src: '/assets/icons/interactions/take-with-food.svg',
    alt: 'Take with food or meals',
    isProhibition: false,
  },
  'consistent-vitamin-k': {
    category: 'consistent-vitamin-k',
    src: '/assets/icons/interactions/consistent-vitamin-k.svg',
    alt: 'Keep vitamin K leafy greens consistent',
    isProhibition: false,
  },
  'keep-steady-general': {
    category: 'keep-steady-general',
    src: '/assets/icons/interactions/keep-steady-general.svg',
    alt: 'Keep intake consistent',
    isProhibition: false,
  },
  'neutral-no-conflict': {
    category: 'neutral-no-conflict',
    src: '/assets/icons/interactions/neutral-no-conflict.svg',
    alt: 'No known conflict',
    isProhibition: false,
  },
  'neutral-conflicting': {
    category: 'neutral-conflicting',
    src: '/assets/icons/interactions/neutral-conflicting.svg',
    alt: 'Conflicting clinical sources',
    isProhibition: false,
  },
  'neutral-unknown': {
    category: 'neutral-unknown',
    src: '/assets/icons/interactions/neutral-unknown.svg',
    alt: 'Not enough clinical evidence',
    isProhibition: false,
  },
};

const VALID_CATEGORIES_BY_OUTCOME: Record<CheckerOutcome, ReadonlySet<InteractionIconCategory>> = {
  avoid: new Set<InteractionIconCategory>([
    'avoid-grapefruit',
    'avoid-alcohol',
    'avoid-dairy',
    'avoid-potassium-salt',
    'avoid-caffeine',
    'avoid-medicine',
    'avoid-herbal',
  ]),
  space_apart: new Set<InteractionIconCategory>([
    'space-caffeine',
    'space-dairy-calcium',
    'space-probiotics-2h',
    'space-apart-general',
    'empty-stomach',
    'take-with-food',
  ]),
  keep_steady: new Set<InteractionIconCategory>([
    'consistent-vitamin-k',
    'keep-steady-general',
  ]),
  no_known_conflict: new Set<InteractionIconCategory>([
    'neutral-no-conflict',
    'take-with-food',
  ]),
  conflicting_sources: new Set<InteractionIconCategory>(['neutral-conflicting']),
  not_enough_evidence: new Set<InteractionIconCategory>(['neutral-unknown']),
};

export function isValidInteractionIconCategory(
  val: unknown
): val is InteractionIconCategory {
  return typeof val === 'string' && val in INTERACTION_ICON_CATALOG;
}

/**
 * Resolves the clinically appropriate SVG icon category for a structured InteractionFinding.
 *
 * Safety contract:
 * - Prohibition icons (`avoid-*`) are ONLY permitted when `finding.outcome === 'avoid'`.
 * - Spacing (`space_apart`) and consistent-intake (`keep_steady`) outcomes NEVER show a
 *   red prohibition slash — even if a raw model payload mislabels them as `avoid-*`.
 */
export function resolveInteractionIconCategory(
  finding: Pick<
    InteractionFinding,
    'outcome' | 'iconCategory' | 'itemA' | 'itemB' | 'headline' | 'action' | 'whenToTakeIt' | 'shortReason'
  >
): InteractionIconCategory {
  const outcome = finding.outcome;

  // 1. Honor explicit structured category ONLY when clinically compatible with the outcome
  if (
    isValidInteractionIconCategory(finding.iconCategory) &&
    VALID_CATEGORIES_BY_OUTCOME[outcome]?.has(finding.iconCategory)
  ) {
    return finding.iconCategory;
  }

  // 2. Remap mismatched prohibition icons if model accidentally emitted avoid-* for spacing/steady
  if (outcome === 'space_apart') {
    if (finding.iconCategory === 'avoid-caffeine') return 'space-caffeine';
    if (finding.iconCategory === 'avoid-dairy') return 'space-dairy-calcium';
  }
  if (outcome === 'keep_steady' && finding.iconCategory === 'avoid-herbal') {
    return 'consistent-vitamin-k';
  }

  const pairText = `${finding.itemA} ${finding.itemB}`.toLowerCase();
  const guidanceText =
    `${finding.headline} ${finding.action} ${finding.whenToTakeIt} ${finding.shortReason}`.toLowerCase();
  const combinedText = `${pairText} ${guidanceText}`;

  if (outcome === 'avoid') {
    if (/\b(grapefruit|pomelo|seville\s*orange|paloma)\b/.test(combinedText)) {
      return 'avoid-grapefruit';
    }
    if (/\b(potassium\s*salt|salt\s*substitute|lite\s*salt|potassium\s*chloride|nu-?salt|no\s*salt)\b/.test(combinedText)) {
      return 'avoid-potassium-salt';
    }
    if (/\b(alcohol|binge\s*drinking|liquor|vodka|whiskey|tequila|wine|beer|cocktail)\b/.test(combinedText)) {
      return 'avoid-alcohol';
    }
    if (/\b(milk|dairy|cheese|yogurt|cream)\b/.test(pairText)) {
      return 'avoid-dairy';
    }
    if (/\b(coffee|espresso|latte|caffeine|cappuccino|energy\s*drink)\b/.test(pairText)) {
      return 'avoid-caffeine';
    }
    if (/\b(st\.?\s*john'?s?\s*wort|hypericum|herbal|botanical|ginkgo|ginseng|garlic\s*supplement|kava|kratom)\b/.test(combinedText)) {
      return 'avoid-herbal';
    }
    return 'avoid-medicine';
  }

  if (outcome === 'space_apart') {
    if (/\b(probiotic|probiotics|yogurt|yoghurt|kefir|live\s*culture)\b/.test(combinedText)) {
      return 'space-probiotics-2h';
    }
    if (/\b(coffee|espresso|latte|caffeine|cappuccino|black\s*tea|green\s*tea)\b/.test(pairText) || /\bbefore\s+(?:drinking\s+)?coffee\b/.test(guidanceText)) {
      return 'space-caffeine';
    }
    if (/\b(calcium|milk|dairy|cheese|oat\s*milk|fortified|tums|citracal|iron|magnesium|zinc|antacid)\b/.test(combinedText)) {
      return 'space-dairy-calcium';
    }
    if (/\b(empty\s*stomach|before\s+(?:eating|breakfast|food|meals?)|plain\s*water\s+first\s+thing)\b/.test(guidanceText)) {
      return 'empty-stomach';
    }
    if (/\b(take\s+with\s+(?:food|a?\s*meals?|breakfast|lunch|dinner)|with\s+meals?\s+to\s+(?:reduce|prevent|avoid)\s+stomach)\b/.test(guidanceText)) {
      return 'take-with-food';
    }
    return 'space-apart-general';
  }

  if (outcome === 'keep_steady') {
    if (/\b(vitamin\s*k|leafy\s*green|spinach|kale|romaine|caesar\s*salad|collard|arugula|chard|broccoli|lettuce|brussels|greens)\b/.test(combinedText)) {
      return 'consistent-vitamin-k';
    }
    return 'keep-steady-general';
  }

  if (outcome === 'no_known_conflict') {
    if (/\b(take\s+with\s+(?:food|a?\s*meals?))\b/.test(guidanceText)) {
      return 'take-with-food';
    }
    return 'neutral-no-conflict';
  }

  if (outcome === 'conflicting_sources') {
    return 'neutral-conflicting';
  }

  return 'neutral-unknown';
}

export function getInteractionIconMeta(
  finding: Pick<
    InteractionFinding,
    'outcome' | 'iconCategory' | 'itemA' | 'itemB' | 'headline' | 'action' | 'whenToTakeIt' | 'shortReason'
  >
): InteractionIconMeta {
  const category = resolveInteractionIconCategory(finding);
  return INTERACTION_ICON_CATALOG[category];
}
