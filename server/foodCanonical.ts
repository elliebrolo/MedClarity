import type { MealSlot } from '../shared/types.ts';

interface CanonicalGroup {
  canonicalKey: string;
  displayLabel: string;
  patterns: RegExp[];
}

const CLINICAL_FOOD_GROUPS: CanonicalGroup[] = [
  {
    canonicalKey: 'coffee_caffeine',
    displayLabel: 'coffee',
    patterns: [/\b(coffee|espresso|latte|cappuccino|americano|cold\s*brew|macchiato|mocha)\b/i],
  },
  {
    canonicalKey: 'dairy_calcium',
    displayLabel: 'dairy or calcium-rich food',
    patterns: [
      /\b(milk|yogurt|yoghurt|kefir|cheese|cheddar|mozzarella|parmesan|cottage\s*cheese|oat\s*milk|almond\s*milk|soy\s*milk|calcium)\b/i,
    ],
  },
  {
    canonicalKey: 'leafy_greens_vit_k',
    displayLabel: 'leafy greens',
    patterns: [
      /\b(spinach|kale|romaine|caesar\s*salad|collard|swiss\s*chard|chard|mustard\s*greens|turnip\s*greens|arugula|broccoli|brussels?\s*sprouts?)\b/i,
    ],
  },
  {
    canonicalKey: 'grapefruit',
    displayLabel: 'grapefruit',
    patterns: [/\b(grapefruit|pomelo|paloma)\b/i],
  },
  {
    canonicalKey: 'alcohol',
    displayLabel: 'alcohol',
    patterns: [/\b(wine|beer|vodka|whiskey|tequila|gin|rum|liquor|cocktail|alcohol)\b/i],
  },
  {
    canonicalKey: 'potassium_salt',
    displayLabel: 'potassium salt substitute',
    patterns: [/\b(lite\s*salt|salt\s*substitute|potassium\s*chloride|nu-?salt|no-?salt)\b/i],
  },
  {
    canonicalKey: 'oats_oatmeal',
    displayLabel: 'oatmeal',
    patterns: [/\b(oatmeal|rolled\s*oats|steel\s*cut\s*oats|oats)\b/i],
  },
  {
    canonicalKey: 'eggs',
    displayLabel: 'eggs',
    patterns: [/\b(eggs?|omelette|omelet|frittata)\b/i],
  },
  {
    canonicalKey: 'green_tea',
    displayLabel: 'green tea',
    patterns: [/\b(green\s*tea|matcha)\b/i],
  },
  {
    canonicalKey: 'cranberry',
    displayLabel: 'cranberry',
    patterns: [/\b(cranberry|cranberries)\b/i],
  },
];

export function normalizeIngredientText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\b(organic|fresh|frozen|low-?fat|non-?fat|fat-?free|whole|2%|1%|skim|unsweetened|plain|sliced|diced|chopped|raw|cooked|steamed|baked|roasted|large|small|medium|cup|cups|oz|lb|lbs|pack|bag|bottle|carton|can)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function canonicalizeFoodItem(raw: string): {
  canonicalKey: string;
  displayLabel: string;
  normalizedName: string;
} {
  const cleaned = raw.trim();
  const normalized = normalizeIngredientText(cleaned) || cleaned.toLowerCase();

  for (const group of CLINICAL_FOOD_GROUPS) {
    if (group.patterns.some((re) => re.test(cleaned) || re.test(normalized))) {
      return {
        canonicalKey: group.canonicalKey,
        displayLabel: group.displayLabel,
        normalizedName: normalized,
      };
    }
  }

  // Fallback singularized canonical stem
  const stem = normalized
    .replace(/\bies\b/g, 'y')
    .replace(/([a-z]{3,})s\b/g, '$1')
    .replace(/\s+/g, '_');

  return {
    canonicalKey: stem || 'unknown_item',
    displayLabel: normalized || cleaned.toLowerCase(),
    normalizedName: normalized || cleaned.toLowerCase(),
  };
}

export function parseTimeToMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export function minutesToHHMM(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function inferMealSlotFromTime(hhmm: string): MealSlot {
  const mins = parseTimeToMinutes(hhmm);
  if (mins === null) return 'snack';
  if (mins >= 5 * 60 && mins <= 10 * 60 + 59) return 'breakfast';
  if (mins >= 11 * 60 && mins <= 15 * 60 + 29) return 'lunch';
  if (mins >= 15 * 60 + 30 && mins <= 21 * 60 + 29) return 'dinner';
  return 'snack';
}

/**
 * Checks whether a list of HH:MM times cluster within +/- maxSpreadMinutes of their median.
 * Returns median rounded to nearest 15 minutes when clustered, otherwise null.
 */
export function computeClusteredTypicalTime(
  times: string[],
  maxSpreadMinutes = 60
): { typicalTime: string; medianMinutes: number; maxDeviation: number } | null {
  const mins = times
    .map(parseTimeToMinutes)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);

  if (mins.length < 3) return null;
  const mid = Math.floor(mins.length / 2);
  const median =
    mins.length % 2 === 1 ? mins[mid] : Math.round((mins[mid - 1] + mins[mid]) / 2);

  let maxDev = 0;
  for (const val of mins) {
    const dev = Math.abs(val - median);
    if (dev > maxDev) maxDev = dev;
  }
  if (maxDev > maxSpreadMinutes) return null;

  const rounded15 = Math.round(median / 15) * 15;
  return {
    typicalTime: minutesToHHMM(rounded15),
    medianMinutes: median,
    maxDeviation: maxDev,
  };
}

export function subtractDaysFromLocalDate(localDate: string, days: number): string {
  const [y, m, d] = localDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() - days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`;
}

export function addDaysToIso(isoOrDate: string, days: number): string {
  const dt = new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) {
    const now = new Date();
    now.setDate(now.getDate() + days);
    return now.toISOString();
  }
  dt.setDate(dt.getDate() + days);
  return dt.toISOString();
}
