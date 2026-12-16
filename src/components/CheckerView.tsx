import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Grid,
  HelpCircle,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Upload,
  Utensils,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getInteractionIconMeta } from '../../shared/interactionIcons.ts';
import type {
  AvailableGroceryItem,
  CheckRecord,
  CheckerOutcome,
  GroceryReceipt,
  InteractionAnalysisResult,
  InteractionFinding,
  MealSlot,
  Medication,
  PatientAllergy,
  PhotoExtractedItem,
  ProfileBundle,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatTime12h, getLocalTimeHHMM, getLocalTodayDate } from '../lib/dateTime.ts';
import { HorizontalTabs } from './HorizontalTabs.tsx';
import { MealIdeasPanel } from './MealIdeasPanel.tsx';

const CLEAR_NO_CONCERNS_MESSAGE =
  'No relevant concerns found in the available information.';

type CheckerLoadingPhase =
  | 'idle'
  | 'analyzing_photo'
  | 'identifying_items'
  | 'checking_sources';

interface CheckerViewProps {
  profileId: string;
  medications: Medication[];
  checks: CheckRecord[];
  allergies: PatientAllergy[];
  dietaryPreferences: string[];
  groceryReceipts: GroceryReceipt[];
  availableGroceries: AvailableGroceryItem[];
  queryText: string;
  onQueryTextChange: (val: string) => void;
  selectedItems: string[];
  onSelectedItemsChange: (items: string[]) => void;
  result: InteractionAnalysisResult | null;
  onResultChange: (res: InteractionAnalysisResult | null) => void;
  onCheckSaved: () => Promise<void>;
  onBundleUpdated: (bundle: ProfileBundle) => void;
  onAskPharmacist: (prefillSubject: string, prefillBody: string) => void;
}

const OUTCOME_PRIORITY: Record<CheckerOutcome, number> = {
  avoid: 6,
  space_apart: 5,
  keep_steady: 4,
  conflicting_sources: 3,
  not_enough_evidence: 2,
  no_known_conflict: 1,
};

const OUTCOME_STYLE: Record<
  CheckerOutcome,
  {
    label: string;
    cardBorderClass: string;
    accentBorderClass: string;
    headerTintClass: string;
    textClass: string;
    Icon: typeof AlertTriangle;
  }
> = {
  avoid: {
    label: 'Avoid together',
    cardBorderClass: 'border-red-200',
    accentBorderClass: 'border-l-[#DC2626]',
    headerTintClass: 'bg-[#FEF2F2]/60',
    textClass: 'text-[#DC2626]',
    Icon: AlertTriangle,
  },
  space_apart: {
    label: 'Space apart',
    cardBorderClass: 'border-amber-200',
    accentBorderClass: 'border-l-[#D97706]',
    headerTintClass: 'bg-[#FFFBEB]/70',
    textClass: 'text-[#B45309]',
    Icon: Clock,
  },
  keep_steady: {
    label: 'Keep steady',
    cardBorderClass: 'border-blue-200',
    accentBorderClass: 'border-l-[#2563EB]',
    headerTintClass: 'bg-[#EFF6FF]/70',
    textClass: 'text-[#1D4ED8]',
    Icon: Scale,
  },
  conflicting_sources: {
    label: 'Conflicting sources',
    cardBorderClass: 'border-amber-200',
    accentBorderClass: 'border-l-[#D97706]',
    headerTintClass: 'bg-[#FFFBEB]/70',
    textClass: 'text-[#B45309]',
    Icon: AlertCircle,
  },
  no_known_conflict: {
    label: 'No known conflict',
    cardBorderClass: 'border-emerald-200',
    accentBorderClass: 'border-l-[#16A34A]',
    headerTintClass: 'bg-[#F0FDF4]/70',
    textClass: 'text-[#15803D]',
    Icon: CheckCircle2,
  },
  not_enough_evidence: {
    label: 'Not enough evidence',
    cardBorderClass: 'border-slate-300',
    accentBorderClass: 'border-l-[#64748B]',
    headerTintClass: 'bg-[#F1F5F9]/70',
    textClass: 'text-[#475569]',
    Icon: HelpCircle,
  },
};

const QUICK_EXAMPLES = [
  'Grapefruit juice',
  'Ibuprofen (Advil)',
  'Spinach salad',
  'Morning coffee',
  'Sea moss gel',
];

const BREAKFAST_DISH_RE =
  /\b(omelette|omelet|eggs?|toast|pancakes?|waffles?|oatmeal|cereal|granola|bagel|muffin|breakfast|yogurt|smoothie|frittata)\b/i;

const PORTION_PAREN_RE =
  /\s*\([^)]*\b(portion|serving|cup|cups|bowl|plate|glass|oz|ml|g|mg|mcg|tbsp|tsp|slice|slices|piece|pieces|omelette|omelet|side|small|medium|large|approx|tablet|tablets|capsule|capsules|scoop|handful)\b[^)]*\)/gi;

const LEAFY_SALAD_RE =
  /^(arugula|spinach|kale|romaine|collard|swiss chard|chard|watercress|mustard greens|bok choy|broccoli|lettuce|mixed greens)\s+salad\b/i;

function fixUnmatchedParens(str: string): string {
  let out = str.trim();
  const opens = (out.match(/\(/g) ?? []).length;
  const closes = (out.match(/\)/g) ?? []).length;
  if (closes > opens) {
    let diff = closes - opens;
    while (diff > 0 && out.endsWith(')')) {
      out = out.slice(0, -1).trim();
      diff -= 1;
    }
  }
  return out;
}

const NUMBER_WORDS = [
  'Zero',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
  'Twenty',
];

function formatFindingCountTitle(count: number): string {
  if (count === 0) return 'No Findings';
  const word = NUMBER_WORDS[count] ?? String(count);
  return `${word} ${count === 1 ? 'Finding' : 'Findings'}`;
}

function capitalizeFirst(str: string): string {
  if (!str) return str;
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function stripDosage(name: string): string {
  return fixUnmatchedParens(name)
    .replace(/\s+\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|units?)\b.*$/i, '')
    .trim();
}

function matchSavedMedication(raw: string, medications: Medication[]): Medication | null {
  const low = raw.toLowerCase();
  for (const med of medications) {
    const nameLow = med.name.toLowerCase();
    const genLow = (med.genericName || '').toLowerCase();
    if (
      low === nameLow ||
      low.startsWith(`${nameLow} `) ||
      low.includes(nameLow) ||
      (genLow && (low === genLow || low.includes(genLow)))
    ) {
      return med;
    }
  }
  return null;
}

function formatShortFoodOrItem(
  raw: string,
  pairedMedName: string,
  finding: InteractionFinding
): string {
  let clean = fixUnmatchedParens(raw);
  clean = clean.replace(PORTION_PAREN_RE, '').trim();

  // Handle breakfast/meal timing with Levothyroxine concisely (e.g. "Breakfast ⇄ Levothyroxine")
  const isLevothyroxine = /levothyroxine|synthroid|levoxyl/i.test(pairedMedName);
  const mentionsBreakfastOrEating =
    /\b(breakfast|before eating|empty stomach|meal)\b/i.test(
      `${finding.headline} ${finding.action} ${finding.whenToTakeIt}`
    );
  const isSpecificDrinkOrCalcium =
    /\b(coffee|espresso|latte|tea|calcium|oat\s*milk|milk|tums|supplement|iron|juice)\b/i.test(
      clean
    );

  if (isLevothyroxine && mentionsBreakfastOrEating && !isSpecificDrinkOrCalcium) {
    if (BREAKFAST_DISH_RE.test(clean)) {
      return 'Breakfast';
    }
    if (clean.length > 26 && /\bwith\b/i.test(clean)) {
      return 'Your meal';
    }
  }

  // Strip verbose preparation clauses like "with oil dressing", "with cherry tomatoes and basil"
  clean = clean
    .replace(
      /\s+(?:with|in|topped with|dressed with|served with|and\s+[^,]{6,})\s+.*$/i,
      ''
    )
    .trim();

  // Shorten leafy green salads cleanly (e.g. "Arugula salad" -> "Arugula")
  const leafyMatch = clean.match(LEAFY_SALAD_RE);
  if (leafyMatch) {
    return capitalizeFirst(leafyMatch[1].toLowerCase());
  }

  // Strip any leftover trailing dosage for non-saved meds/supplements if very long
  if (clean.length > 28) {
    clean = stripDosage(clean);
  }

  // Keep concise length if still verbose
  if (clean.length > 32) {
    const firstSegment = clean.split(/[,;/]/)[0]?.trim() || clean;
    if (firstSegment.length <= 32) {
      clean = firstSegment;
    } else {
      const words = firstSegment.split(/\s+/);
      let acc = '';
      for (const w of words) {
        if ((acc + ' ' + w).trim().length > 28) break;
        acc = (acc + ' ' + w).trim();
      }
      clean = acc || firstSegment.slice(0, 28).trim();
    }
  }

  return capitalizeFirst(fixUnmatchedParens(clean));
}

function extractCheckedItemFromCombined(
  raw: string,
  med: Medication,
  checkedItems: string[]
): string | null {
  const low = raw.toLowerCase();
  for (const checked of checkedItems) {
    if (checked && low.includes(checked.toLowerCase())) {
      return checked;
    }
  }
  // Fallback: remove the medicine name & connecting "and"
  const escapedMed = med.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stripped = raw
    .replace(new RegExp(`\\b${escapedMed}\\b(?:\\s+\\d+(?:\\.\\d+)?\\s*(?:mg|mcg|g|ml|iu))?`, 'gi'), '')
    .replace(/^\s*(?:and|\+|with|&)\s+/i, '')
    .replace(/\s+(?:and|\+|with|&)\s*$/i, '')
    .trim();
  return stripped || null;
}

function getConcisePairTitles(
  finding: InteractionFinding,
  medications: Medication[],
  checkedItems: string[]
): { left: string; right: string } {
  const medA = matchSavedMedication(finding.itemA, medications);
  const medB = matchSavedMedication(finding.itemB, medications);

  // Guard against model returning e.g. itemA="Ibuprofen (Advil) and Warfarin 5 mg", itemB="Warfarin 5 mg"
  if (medA && medB && medA.id === medB.id) {
    const right = stripDosage(medA.name);
    const extracted =
      extractCheckedItemFromCombined(finding.itemA, medA, checkedItems) ||
      extractCheckedItemFromCombined(finding.itemB, medB, checkedItems) ||
      checkedItems[0] ||
      finding.itemA;
    const left = formatShortFoodOrItem(extracted, right, finding);
    return { left, right };
  }

  if (medA && !medB) {
    const right = stripDosage(medA.name);
    const left = formatShortFoodOrItem(finding.itemB, right, finding);
    return { left, right };
  }
  if (medB && !medA) {
    const right = stripDosage(medB.name);
    const left = formatShortFoodOrItem(finding.itemA, right, finding);
    return { left, right };
  }
  if (medA && medB) {
    return { left: stripDosage(medA.name), right: stripDosage(medB.name) };
  }

  return {
    left: formatShortFoodOrItem(finding.itemA, finding.itemB, finding),
    right: capitalizeFirst(stripDosage(finding.itemB)),
  };
}

interface PreparedFinding {
  finding: InteractionFinding;
  leftTitle: string;
  rightTitle: string;
}

function FindingCard({ item }: { item: PreparedFinding }) {
  const { finding, leftTitle, rightTitle } = item;
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const style = OUTCOME_STYLE[finding.outcome] ?? OUTCOME_STYLE.not_enough_evidence;
  const Icon = style.Icon;
  const iconMeta = getInteractionIconMeta(finding);
  const sources = Array.isArray(finding.sources) ? finding.sources : [];

  const actionText = (finding.action || '').trim();
  const reasonText = (finding.shortReason || '').trim();
  const showSeparateReason =
    Boolean(reasonText) &&
    reasonText.toLowerCase() !== actionText.toLowerCase();

  return (
    <article
      className={`overflow-hidden rounded-xl border border-l-4 bg-white ${style.cardBorderClass} ${style.accentBorderClass}`}
    >
      <div className="p-5 sm:p-6">
        {/* Pictorial SVG icon aligned vertically to the left of outcome + pair heading */}
        <div className="flex items-center gap-4">
          <img
            src={iconMeta.src}
            alt={iconMeta.alt}
            width={44}
            height={44}
            className="h-11 w-11 shrink-0 select-none"
          />

          <div className="min-w-0 flex-1">
            {/* Outcome status label */}
            <div className="flex items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1.5 text-sm font-semibold ${style.textClass}`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{style.label}</span>
              </span>
            </div>

            {/* Concise pair title with interaction arrow symbol (⇄) */}
            <h3 className="mt-1 flex flex-wrap items-center gap-2 text-lg font-semibold text-slate-900">
              <span>{leftTitle}</span>
              <ArrowLeftRight
                className="h-4 w-4 shrink-0 text-slate-500"
                aria-hidden="true"
              />
              <span className="sr-only">and</span>
              <span>{rightTitle}</span>
            </h3>
          </div>
        </div>

        {/* Full written explanation (actionable guidance + clinical reason) */}
        {(actionText || reasonText) && (
          <div className="mt-3 space-y-1.5 sm:pl-[60px]">
            {actionText && (
              <p className="text-sm font-medium text-slate-800 leading-relaxed prose-measure">
                {actionText}
              </p>
            )}
            {showSeparateReason && (
              <p className="text-sm text-slate-600 leading-relaxed prose-measure">
                {reasonText}
              </p>
            )}
          </div>
        )}

        {/* Conflicting sources side-by-side notes when applicable */}
        {finding.outcome === 'conflicting_sources' && finding.conflictingExcerpts && (
          <div className="mt-4 grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2">
            <div>
              <p className="text-xs font-semibold text-slate-700">
                {finding.conflictingExcerpts.sourceA}
              </p>
              <p className="mt-1 text-sm text-slate-600">
                {finding.conflictingExcerpts.excerptA}
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-700">
                {finding.conflictingExcerpts.sourceB}
              </p>
              <p className="mt-1 text-sm text-slate-600">
                {finding.conflictingExcerpts.excerptB}
              </p>
            </div>
          </div>
        )}

        {/* Dropdown Sources (hidden when there are 0 sources) */}
        {sources.length > 0 && (
          <div className="mt-4 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => setSourcesOpen((o) => !o)}
              className="inline-flex min-h-[36px] items-center gap-1.5 text-sm font-medium text-[#0F766E] hover:underline"
              aria-expanded={sourcesOpen}
            >
              <span>Sources ({sources.length})</span>
              {sourcesOpen ? (
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            {sourcesOpen && (
              <div className="mt-3 space-y-3 text-sm">
                {finding.certaintyNote && (
                  <p className="text-slate-600 prose-measure">{finding.certaintyNote}</p>
                )}
                <ul className="space-y-3">
                  {sources.map((src, idx) => (
                    <li
                      key={`${src.url}_${idx}`}
                      className="rounded-lg border border-slate-200 bg-slate-50 p-3.5"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-medium text-slate-900">{src.title}</span>
                        <span className="text-xs text-slate-500">
                          {src.publisher}
                          {src.section ? ` · ${src.section}` : ''}
                        </span>
                      </div>
                      {src.excerpt && (
                        <blockquote className="mt-2 text-xs text-slate-700 leading-relaxed">
                          “{src.excerpt}”
                        </blockquote>
                      )}
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] hover:underline"
                      >
                        <span>Open official source</span>
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

function mergeUniqueItems(existing: string[], incoming: string[]): string[] {
  const result = [...existing];
  const seen = new Set(existing.map((s) => s.trim().toLowerCase()));
  for (const raw of incoming) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

function formatCheckHistoryTimestamp(checkDate: string, createdAt: string): string {
  let datePart = checkDate;
  if (/^\d{4}-\d{2}-\d{2}$/.test(checkDate)) {
    const [y, m, d] = checkDate.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    datePart = dt.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  let timePart = '';
  const parsed = new Date(createdAt);
  if (!Number.isNaN(parsed.getTime())) {
    const hh = String(parsed.getHours()).padStart(2, '0');
    const mm = String(parsed.getMinutes()).padStart(2, '0');
    timePart = formatTime12h(`${hh}:${mm}`);
  }
  return timePart ? `${datePart} · ${timePart}` : datePart;
}

export function CheckerView({
  profileId,
  medications,
  checks,
  allergies,
  dietaryPreferences,
  groceryReceipts,
  availableGroceries,
  queryText,
  onQueryTextChange,
  selectedItems,
  onSelectedItemsChange,
  result,
  onResultChange,
  onCheckSaved,
  onBundleUpdated,
  onAskPharmacist,
}: CheckerViewProps) {
  const [inputMode, setInputMode] = useState<'meal' | 'quick' | 'ideas'>('meal');
  const [loadingPhase, setLoadingPhase] = useState<CheckerLoadingPhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [lastFailedAction, setLastFailedAction] = useState<(() => void) | null>(null);
  const [showMatrix, setShowMatrix] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const infoWrapperRef = useRef<HTMLDivElement | null>(null);

  // Check history side panel state
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState('');

  // Transient "Check a meal" photo, camera, inline ingredient confirmation, and Mark as eaten state
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoUploadedAt, setPhotoUploadedAt] = useState<string | null>(null);
  const [photoItems, setPhotoItems] = useState<PhotoExtractedItem[]>([]);
  const [photoNote, setPhotoNote] = useState('');
  const [mealReviewActive, setMealReviewActive] = useState(false);
  const [newIngredientText, setNewIngredientText] = useState('');
  const [lastCheckId, setLastCheckId] = useState<string | null>(null);
  const [lastCheckFromPhoto, setLastCheckFromPhoto] = useState(false);

  // Explicit "Mark as eaten" state (eatenDate/eatenTime kept separate from photoUploadedAt)
  const [markEatenOpen, setMarkEatenOpen] = useState(false);
  const [eatenDate, setEatenDate] = useState(getLocalTodayDate());
  const [eatenTime, setEatenTime] = useState(getLocalTimeHHMM());
  const [eatenSlot, setEatenSlot] = useState<MealSlot>('breakfast');
  const [savingEatenMeal, setSavingEatenMeal] = useState(false);
  const [eatenMealSaved, setEatenMealSaved] = useState(false);

  const isBusy = loadingPhase !== 'idle';
  const scanningPhoto = loadingPhase === 'analyzing_photo';
  const checkingInteractions =
    loadingPhase === 'identifying_items' || loadingPhase === 'checking_sources';

  const statusAnnouncement =
    loadingPhase === 'analyzing_photo'
      ? 'Analyzing your photo…'
      : loadingPhase === 'identifying_items'
      ? 'Identifying items…'
      : loadingPhase === 'checking_sources'
      ? 'Checking interaction sources…'
      : '';

  const inferSlot = (hhmm: string): MealSlot => {
    const h = Number(hhmm.split(':')[0] ?? 12);
    if (h >= 4 && h < 11) return 'breakfast';
    if (h >= 11 && h < 16) return 'lunch';
    if (h >= 16 && h < 22) return 'dinner';
    return 'snack';
  };

  const stopCameraStream = useCallback(() => {
    if (cameraStreamRef.current) {
      for (const track of cameraStreamRef.current.getTracks()) {
        track.stop();
      }
      cameraStreamRef.current = null;
    }
    setCameraOpen(false);
  }, []);

  useEffect(() => {
    return () => {
      if (cameraStreamRef.current) {
        for (const track of cameraStreamRef.current.getTracks()) {
          track.stop();
        }
        cameraStreamRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    stopCameraStream();
    setPhotoPreviewUrl(null);
    setPhotoUploadedAt(null);
    setPhotoItems([]);
    setPhotoNote('');
    setMealReviewActive(false);
    setNewIngredientText('');
    setLastCheckFromPhoto(false);
    setLastCheckId(null);
    setMarkEatenOpen(false);
    setEatenMealSaved(false);
    setError(null);
    setLastFailedAction(null);
  }, [profileId, stopCameraStream]);

  useEffect(() => {
    if (cameraOpen && videoRef.current && cameraStreamRef.current) {
      videoRef.current.srcObject = cameraStreamRef.current;
    }
  }, [cameraOpen]);

  // Close info popover on outside click or Escape
  useEffect(() => {
    if (!infoOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (infoWrapperRef.current && !infoWrapperRef.current.contains(e.target as Node)) {
        setInfoOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInfoOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [infoOpen]);

  // Close Check history side panel on Escape
  useEffect(() => {
    if (!historyOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHistoryOpen(false);
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [historyOpen]);

  const runAnalysis = async (
    itemsToRun: string[],
    options?: { fromMealPhoto?: boolean; parseFirst?: boolean }
  ) => {
    if (isBusy) return;
    const cleaned = itemsToRun.map((s) => s.trim()).filter(Boolean);
    if (cleaned.length === 0) {
      setError('Enter at least one food, drink, supplement, or medicine to check.');
      setLastFailedAction(null);
      return;
    }

    setError(null);
    setLastFailedAction(null);
    setShowMatrix(false);
    setEatenMealSaved(false);

    try {
      let queryItems = cleaned;
      let unrecognizedItems: string[] = [];
      let incompleteChecks: string[] = [];

      // Step 1 for Quick check: "Identifying items…"
      if (options?.parseFirst) {
        setLoadingPhase('identifying_items');
        const parsed = await api.parseQuickCheck(cleaned);
        if (parsed.items.length === 0 && parsed.unrecognizedItems.length > 0) {
          setError(
            `We could not recognize "${parsed.unrecognizedItems.join(', ')}". Try a specific food, drink, supplement, or medicine name.`
          );
          setLastFailedAction(() => () => void runAnalysis(cleaned, options));
          return;
        }
        queryItems = parsed.items.length > 0 ? parsed.items : cleaned;
        unrecognizedItems = parsed.unrecognizedItems;
        incompleteChecks = parsed.incompleteNotes;
      }

      // Step 2: "Checking interaction sources…"
      setLoadingPhase('checking_sources');
      const resp = await api.analyzeInteractions({
        profileId,
        queryItems,
        unrecognizedItems,
        incompleteChecks,
        checkDate: getLocalTodayDate(),
      });
      onResultChange(resp.result);
      setLastCheckId(resp.check.id);
      setLastCheckFromPhoto(Boolean(options?.fromMealPhoto));
      setMarkEatenOpen(false);
      onBundleUpdated(resp.bundle);
      await onCheckSaved();
    } catch (err: unknown) {
      // Preserve input and offer "Try again"
      setError(
        err instanceof Error ? err.message : 'Could not complete check. Please try again.'
      );
      setLastFailedAction(() => () => void runAnalysis(cleaned, options));
    } finally {
      setLoadingPhase('idle');
    }
  };

  const commitDraftToChips = (rawText: string): string[] => {
    const parts = rawText
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return selectedItems;
    const merged = mergeUniqueItems(selectedItems, parts);
    onSelectedItemsChange(merged);
    onQueryTextChange('');
    return merged;
  };

  const handleInputChange = (val: string) => {
    if (val.includes(',') || val.includes(';')) {
      const segments = val.split(/[,;]/);
      const completed = segments.slice(0, -1).map((s) => s.trim()).filter(Boolean);
      const remainder = segments[segments.length - 1] ?? '';
      if (completed.length > 0) {
        onSelectedItemsChange(mergeUniqueItems(selectedItems, completed));
      }
      onQueryTextChange(remainder);
      return;
    }
    onQueryTextChange(val);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    const itemsToCheck = commitDraftToChips(queryText);
    void runAnalysis(itemsToCheck, { fromMealPhoto: false, parseFirst: true });
  };

  const handleExampleClick = (example: string) => {
    if (isBusy) return;
    setError(null);
    setLastFailedAction(null);
    const merged = mergeUniqueItems(selectedItems, [example]);
    onSelectedItemsChange(merged);
  };

  const handleRemoveChip = (itemToRemove: string) => {
    if (isBusy) return;
    const next = selectedItems.filter(
      (it) => it.toLowerCase() !== itemToRemove.toLowerCase()
    );
    onSelectedItemsChange(next);
    if (next.length === 0) {
      onResultChange(null);
    }
  };

  const handleClearAll = () => {
    if (isBusy) return;
    onSelectedItemsChange([]);
    onQueryTextChange('');
    onResultChange(null);
    setError(null);
    setLastFailedAction(null);
  };

  const preparePhotoForUpload = async (
    file: File
  ): Promise<{ dataUrl: string; mimeType: string }> => {
    const rawDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Could not read the selected photo.'));
      reader.readAsDataURL(file);
    });

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode skipped'));
        el.src = rawDataUrl;
      });
      const MAX_DIM = 1600;
      const scale = Math.min(1, MAX_DIM / Math.max(img.width || 1, img.height || 1));
      const targetW = Math.max(1, Math.round(img.width * scale));
      const targetH = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const compressed = canvas.toDataURL('image/jpeg', 0.85);
        if (compressed.startsWith('data:image/jpeg;base64,')) {
          return { dataUrl: compressed, mimeType: 'image/jpeg' };
        }
      }
    } catch {
      // Fall back to original file data URL
    }

    return {
      dataUrl: rawDataUrl,
      mimeType: file.type || 'image/jpeg',
    };
  };

  const extractIngredientsFromDataUrl = async (dataUrl: string, mimeType: string) => {
    if (isBusy) return;
    setError(null);
    setLastFailedAction(null);
    setLoadingPhase('analyzing_photo');
    setPhotoPreviewUrl(dataUrl);
    const uploadedIso = new Date().toISOString();
    setPhotoUploadedAt(uploadedIso);
    try {
      const extracted = await api.extractPhotoItems({
        imageBase64: dataUrl,
        mimeType,
        profileId,
      });
      const safeItems = Array.isArray(extracted?.items) ? extracted.items : [];
      const safeNote = typeof extracted?.note === 'string' ? extracted.note : '';
      setPhotoItems(safeItems);
      setPhotoNote(safeNote);
      setMealReviewActive(true);
      setNewIngredientText('');
      setEatenMealSaved(false);
    } catch (err: unknown) {
      // Preserve submitted photo and offer "Try again"
      setMealReviewActive(false);
      setError(err instanceof Error ? err.message : 'Could not read that photo.');
      setLastFailedAction(() => () => void extractIngredientsFromDataUrl(dataUrl, mimeType));
    } finally {
      setLoadingPhase('idle');
    }
  };

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isBusy) return;

    stopCameraStream();
    try {
      const { dataUrl, mimeType } = await preparePhotoForUpload(file);
      await extractIngredientsFromDataUrl(dataUrl, mimeType);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not read that photo.');
    }
  };

  const handleTakePhotoClick = async () => {
    if (isBusy) return;
    setError(null);
    setLastFailedAction(null);
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        cameraStreamRef.current = stream;
        setCameraOpen(true);
        return;
      } catch {
        // Camera permission unavailable or no webcam — fall back to native camera/file picker
      }
    }
    cameraInputRef.current?.click();
  };

  const handleCaptureCameraFrame = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      stopCameraStream();
      cameraInputRef.current?.click();
      return;
    }
    const MAX_DIM = 1600;
    const scale = Math.min(1, MAX_DIM / Math.max(video.videoWidth, video.videoHeight));
    const targetW = Math.max(1, Math.round(video.videoWidth * scale));
    const targetH = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      stopCameraStream();
      return;
    }
    ctx.drawImage(video, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    stopCameraStream();
    await extractIngredientsFromDataUrl(dataUrl, 'image/jpeg');
  };

  const handleUpdateMealIngredient = (id: string, patch: Partial<PhotoExtractedItem>) => {
    setPhotoItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const handleRemoveMealIngredient = (id: string) => {
    setPhotoItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handleAddMealIngredient = (e: React.FormEvent) => {
    e.preventDefault();
    const parts = newIngredientText
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    setPhotoItems((prev) => [
      ...prev,
      ...parts.map((name, idx) => ({
        id: `manual_${Date.now()}_${idx}`,
        name,
        category: 'food' as const,
        strengthOrAmount: '',
        needsReview: false,
        reviewReason: '',
        confirmed: true,
      })),
    ]);
    setNewIngredientText('');
  };

  const handleResetMealReview = () => {
    stopCameraStream();
    setPhotoPreviewUrl(null);
    setPhotoUploadedAt(null);
    setPhotoItems([]);
    setPhotoNote('');
    setMealReviewActive(false);
    setNewIngredientText('');
    setError(null);
    setLastFailedAction(null);
    setEatenMealSaved(false);
    setMarkEatenOpen(false);
  };

  const mealIngredientNames = useMemo(() => {
    const names = photoItems
      .map((it) => {
        const name = typeof it?.name === 'string' ? it.name.trim() : '';
        const strength =
          typeof it?.strengthOrAmount === 'string' ? it.strengthOrAmount.trim() : '';
        return strength ? `${name} ${strength}`.trim() : name;
      })
      .filter(Boolean);
    return mergeUniqueItems([], names);
  }, [photoItems]);

  const handleCheckMealIngredients = () => {
    if (isBusy) return;
    if (mealIngredientNames.length === 0) {
      setError('Add or confirm at least one ingredient before checking.');
      return;
    }
    onSelectedItemsChange(mealIngredientNames);
    onQueryTextChange('');
    void runAnalysis(mealIngredientNames, { fromMealPhoto: true, parseFirst: false });
  };

  const handleSaveEatenMeal = async (e: React.FormEvent) => {
    e.preventDefault();
    const ingredientsToSave =
      mealIngredientNames.length > 0 ? mealIngredientNames : result?.checkedItems ?? [];
    if (ingredientsToSave.length === 0) return;
    setSavingEatenMeal(true);
    setError(null);
    try {
      const resp = await api.addConfirmedMeal(profileId, {
        mealLabel: ingredientsToSave.slice(0, 3).join(', '),
        confirmedIngredients: ingredientsToSave,
        mealSlot: eatenSlot,
        eatenDate,
        eatenTime,
        uploadedAt: photoUploadedAt,
        sourceCheckId: lastCheckId,
        clientToday: getLocalTodayDate(),
      });
      onBundleUpdated(resp.bundle);
      setEatenMealSaved(true);
      setMarkEatenOpen(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save confirmed meal.');
    } finally {
      setSavingEatenMeal(false);
    }
  };

  // Show ONLY actionable concerns (avoid, space_apart, keep_steady, conflicting_sources, not_enough_evidence)
  // grouped cleanly by pair & outcome; suppress safe-pair clutter.
  const distinctFindings = useMemo<PreparedFinding[]>(() => {
    if (!result) return [];
    const rawFindings = Array.isArray(result.findings)
      ? result.findings.filter((f) => f.outcome !== 'no_known_conflict')
      : [];

    if (rawFindings.length === 0) {
      return [];
    }

    const sorted = [...rawFindings].sort(
      (a, b) => (OUTCOME_PRIORITY[b.outcome] ?? 0) - (OUTCOME_PRIORITY[a.outcome] ?? 0)
    );

    const checkedItems = Array.isArray(result.checkedItems) ? result.checkedItems : [];
    const seenKeys = new Map<string, PreparedFinding>();
    for (const f of sorted) {
      const { left, right } = getConcisePairTitles(f, medications, checkedItems);
      const dedupeKey = `${left.toLowerCase()}::${right.toLowerCase()}::${f.outcome}`;
      const existing = seenKeys.get(dedupeKey);
      if (!existing) {
        seenKeys.set(dedupeKey, { finding: f, leftTitle: left, rightTitle: right });
      } else {
        const mergedSources = [...(existing.finding.sources ?? [])];
        const urls = new Set(mergedSources.map((s) => `${s.url}|${s.excerpt}`));
        for (const s of f.sources ?? []) {
          const k = `${s.url}|${s.excerpt}`;
          if (!urls.has(k)) {
            urls.add(k);
            mergedSources.push(s);
          }
        }
        existing.finding = { ...existing.finding, sources: mergedSources };
      }
    }
    return Array.from(seenKeys.values());
  }, [result, medications]);

  // Flat chronological list of past checks (most recent first, filtered by search input)
  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    const sorted = [...checks].sort(
      (a, b) => b.checkDate.localeCompare(a.checkDate) || b.createdAt.localeCompare(a.createdAt)
    );
    if (!q) return sorted;
    return sorted.filter((chk) => {
      const itemsStr = chk.queryItems.join(' ').toLowerCase();
      const headlineStr = (chk.summaryHeadline || '').toLowerCase();
      const dateStr = formatCheckHistoryTimestamp(chk.checkDate, chk.createdAt).toLowerCase();
      return itemsStr.includes(q) || headlineStr.includes(q) || dateStr.includes(q);
    });
  }, [checks, historySearch]);

  const handleViewSavedCheck = (chk: CheckRecord) => {
    setError(null);
    setLastFailedAction(null);
    setShowMatrix(false);
    setInputMode('quick');
    onSelectedItemsChange(chk.queryItems);
    onQueryTextChange('');
    onResultChange(chk.resultJson);
    setLastCheckFromPhoto(false);
    setHistoryOpen(false);
  };

  const handleCheckAgain = (chk: CheckRecord) => {
    setHistoryOpen(false);
    setInputMode('quick');
    onSelectedItemsChange(chk.queryItems);
    onQueryTextChange('');
    void runAnalysis(chk.queryItems, { fromMealPhoto: false, parseFirst: true });
  };

  const pairwiseMatrix = Array.isArray(result?.pairwiseMatrix) ? result.pairwiseMatrix : [];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-slate-900 sm:text-3xl">Interaction Check</h1>

        <button
          type="button"
          onClick={() => setHistoryOpen(true)}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-[#0F766E]/45 bg-[#0F766E]/[0.06] px-4 py-2 text-sm font-medium text-[#0F766E] hover:bg-[#0F766E]/12 whitespace-nowrap"
        >
          <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Check history</span>
        </button>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-6" aria-busy={isBusy}>
        {/* Horizontal underline tabs: Check a meal · Quick check · Meal ideas */}
        <HorizontalTabs<'meal' | 'quick' | 'ideas'>
          idPrefix="checker-mode"
          ariaLabel="Interaction check options"
          activeId={inputMode}
          items={[
            { id: 'meal', label: 'Check a meal', icon: Camera },
            { id: 'quick', label: 'Quick check', icon: Search },
            { id: 'ideas', label: 'Meal ideas', icon: Utensils },
          ]}
          onChange={(nextMode) => {
            if (nextMode !== 'meal') {
              stopCameraStream();
            }
            setInputMode(nextMode);
            setError(null);
            setLastFailedAction(null);
          }}
        />

        {/* Hidden file inputs for Check a meal */}
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={handlePhotoSelected}
        />
        <input
          ref={uploadInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={handlePhotoSelected}
        />

        {inputMode === 'meal' && (
          <div
            id="checker-mode-panel-meal"
            className="mt-5"
            role="tabpanel"
            aria-labelledby="checker-mode-tab-meal"
          >
            {cameraOpen ? (
              <div className="space-y-4">
                <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-950">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="max-h-[340px] w-full object-contain"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleCaptureCameraFrame}
                    className="inline-flex min-h-[46px] items-center gap-2 rounded-lg bg-[#0F766E] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#0D5F59] whitespace-nowrap"
                  >
                    <Camera className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Capture photo</span>
                  </button>
                  <button
                    type="button"
                    onClick={stopCameraStream}
                    className="inline-flex min-h-[42px] items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : scanningPhoto ? (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-4 py-4 text-sm text-slate-700"
              >
                {photoPreviewUrl && (
                  <img
                    src={photoPreviewUrl}
                    alt="Meal photo being analyzed"
                    className="h-16 w-16 shrink-0 rounded-lg border border-slate-200 object-cover opacity-80"
                  />
                )}
                <div className="flex items-center gap-2.5">
                  <Loader2
                    className="h-5 w-5 shrink-0 animate-spin text-[#0F766E]"
                    aria-hidden="true"
                  />
                  <span className="font-medium text-slate-800">Analyzing your photo…</span>
                </div>
              </div>
            ) : mealReviewActive ? (
              <div className="space-y-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-start gap-4">
                    {photoPreviewUrl && (
                      <img
                        src={photoPreviewUrl}
                        alt="Meal photo being reviewed"
                        className="h-20 w-20 shrink-0 rounded-lg border border-slate-200 object-cover"
                      />
                    )}
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        Confirm ingredients before checking
                      </h2>
                      <p className="mt-1 text-sm text-slate-600 prose-measure">
                        Confirm, edit, remove, or add any missing ingredients. Your photo is not saved.
                      </p>
                      {photoNote && (
                        <p className="mt-1.5 text-xs text-slate-500 prose-measure">{photoNote}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleTakePhotoClick}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Retake</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => uploadInputRef.current?.click()}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Upload photo</span>
                    </button>
                  </div>
                </div>

                {photoItems.length === 0 ? (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                    No ingredients identified yet. Add ingredients below to check them against your medicines.
                  </p>
                ) : (
                  <ul className="space-y-2.5" aria-label="Identified ingredients">
                    {photoItems.map((item) => (
                      <li
                        key={item.id}
                        className={`flex flex-col gap-2.5 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between ${
                          item.needsReview && !item.confirmed
                            ? 'border-amber-300 bg-[#FFFBEB]'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                            <input
                              type="text"
                              value={item.name}
                              disabled={isBusy}
                              onChange={(e) =>
                                handleUpdateMealIngredient(item.id, {
                                  name: e.target.value,
                                  confirmed: false,
                                })
                              }
                              aria-label="Ingredient name"
                              placeholder="Ingredient name"
                              className="min-h-[38px] w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none sm:flex-1"
                            />
                            {item.strengthOrAmount && (
                              <input
                                type="text"
                                value={item.strengthOrAmount}
                                disabled={isBusy}
                                onChange={(e) =>
                                  handleUpdateMealIngredient(item.id, {
                                    strengthOrAmount: e.target.value,
                                    confirmed: false,
                                  })
                                }
                                aria-label="Amount or strength"
                                placeholder="Amount (optional)"
                                className="min-h-[38px] w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 focus:border-[#0F766E] focus:outline-none sm:w-40"
                              />
                            )}
                          </div>
                          {item.needsReview && !item.confirmed && (
                            <p className="text-xs font-medium text-[#B45309]">
                              Double-check: {item.reviewReason || 'Ingredient was partly unclear.'}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handleUpdateMealIngredient(item.id, {
                                confirmed: !item.confirmed,
                                needsReview: false,
                              })
                            }
                            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                              item.confirmed
                                ? 'border-emerald-300 bg-[#F0FDF4] text-[#15803D]'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{item.confirmed ? 'Confirmed' : 'Confirm'}</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRemoveMealIngredient(item.id)}
                            aria-label={`Remove ${item.name || 'ingredient'}`}
                            className="inline-flex min-h-[38px] items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap"
                          >
                            <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                {/* Add missing ingredient */}
                <form onSubmit={handleAddMealIngredient} className="flex flex-col gap-2.5 sm:flex-row">
                  <input
                    type="text"
                    disabled={isBusy}
                    value={newIngredientText}
                    onChange={(e) => setNewIngredientText(e.target.value)}
                    placeholder="Add a missing ingredient (e.g., spinach, dressing, grapefruit)"
                    aria-label="Add an ingredient"
                    className="min-h-[42px] flex-1 rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isBusy || !newIngredientText.trim()}
                    className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Add ingredient</span>
                  </button>
                </form>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleResetMealReview}
                    className="text-sm font-medium text-slate-600 hover:text-slate-900 disabled:opacity-50"
                  >
                    Start over
                  </button>

                  <button
                    type="button"
                    disabled={isBusy || mealIngredientNames.length === 0}
                    onClick={handleCheckMealIngredients}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0F766E] px-5 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60 whitespace-nowrap"
                  >
                    {checkingInteractions && (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    )}
                    <span>
                      {checkingInteractions ? 'Checking interaction sources…' : 'Check interactions'}
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-sm text-slate-600 prose-measure">
                  Take a photo of your meal or drink to identify ingredients and review them before checking against your medicines.
                </p>

                {photoPreviewUrl && error && (
                  <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <img
                      src={photoPreviewUrl}
                      alt="Submitted meal photo"
                      className="h-14 w-14 rounded-md border border-slate-200 object-cover"
                    />
                    <p className="text-xs text-slate-600">
                      Your photo is still ready—click Try again below or pick a different picture.
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleTakePhotoClick}
                    className="inline-flex min-h-[48px] items-center justify-center gap-2.5 rounded-lg bg-[#0F766E] px-6 py-3 text-base font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60 whitespace-nowrap"
                  >
                    <Camera className="h-5 w-5 shrink-0" aria-hidden="true" />
                    <span>Take a photo</span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => uploadInputRef.current?.click()}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
                  >
                    <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Upload photo</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {inputMode === 'quick' && (
          <div
            id="checker-mode-panel-quick"
            className="mt-5"
            role="tabpanel"
            aria-labelledby="checker-mode-tab-quick"
          >
            <form onSubmit={handleSubmit}>
              <div className="relative flex items-center gap-1.5" ref={infoWrapperRef}>
                <label htmlFor="checker-input" className="text-sm font-medium text-slate-800">
                  Search for foods, drinks, supplements, and more
                </label>
                <button
                  type="button"
                  onClick={() => setInfoOpen((o) => !o)}
                  aria-label="Search tips"
                  aria-expanded={infoOpen}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
                >
                  <Info className="h-4 w-4" aria-hidden="true" />
                </button>

                {infoOpen && (
                  <div
                    role="tooltip"
                    className="absolute left-0 top-full z-20 mt-1.5 max-w-xs rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs text-slate-700 shadow-md"
                  >
                    Separate multiple items with commas. Brand names and meals work too.
                  </div>
                )}
              </div>

              <div className="mt-3 flex flex-col gap-3 sm:flex-row">
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="checker-input"
                    type="text"
                    disabled={isBusy}
                    value={queryText}
                    onChange={(e) => handleInputChange(e.target.value)}
                    placeholder="For example: grapefruit juice, Advil, Caesar salad"
                    className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none disabled:bg-slate-50"
                  />
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0F766E] px-5 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60 whitespace-nowrap"
                  >
                    {checkingInteractions && (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    )}
                    <span>
                      {loadingPhase === 'identifying_items'
                        ? 'Identifying items…'
                        : loadingPhase === 'checking_sources'
                        ? 'Checking interaction sources…'
                        : 'Check interactions'}
                    </span>
                  </button>
                </div>
              </div>
            </form>

            {/* Selected items as removable wrapping chips */}
            {selectedItems.length > 0 && (
              <div className="mt-4 space-y-2">
                <div className="flex flex-wrap items-center gap-2" aria-label="Selected items">
                  {selectedItems.map((item) => (
                    <span
                      key={item}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#0F766E]/35 bg-[#0F766E]/8 py-1.5 pl-3.5 pr-2 text-sm font-medium text-[#0F766E]"
                    >
                      <span>{item}</span>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleRemoveChip(item)}
                        aria-label={`Remove ${item}`}
                        className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[#0F766E] hover:bg-[#0F766E]/15 disabled:opacity-50"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
                <div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleClearAll}
                    className="text-xs font-medium text-[#0F766E] hover:underline disabled:opacity-50"
                  >
                    Clear all
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span>Try:</span>
              {QUICK_EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleExampleClick(ex)}
                  className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200 hover:text-slate-900 disabled:opacity-50"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>
        )}

        {inputMode === 'ideas' && (
          <div
            id="checker-mode-panel-ideas"
            role="tabpanel"
            aria-labelledby="checker-mode-tab-ideas"
          >
            <MealIdeasPanel
              profileId={profileId}
              allergies={allergies}
              dietaryPreferences={dietaryPreferences}
              groceryReceipts={groceryReceipts}
              availableGroceries={availableGroceries}
              onBundleUpdated={onBundleUpdated}
            />
          </div>
        )}

        {/* Accessible truthful status announcement bar (no fake percentages) */}
        {checkingInteractions && (
          <div
            role="status"
            aria-live="polite"
            className="mt-4 flex items-center gap-2.5 rounded-lg border border-teal-200 bg-[#0F766E]/[0.05] px-4 py-3 text-sm font-medium text-[#0F766E]"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            <span>{statusAnnouncement}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-[#FEF2F2] px-4 py-3 text-sm text-slate-900"
          >
            <span>{error}</span>
            {lastFailedAction && (
              <button
                type="button"
                onClick={() => lastFailedAction()}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-red-300 bg-white px-3 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 whitespace-nowrap"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Try again</span>
              </button>
            )}
          </div>
        )}
      </section>

      {/* Pending skeleton when no previous result exists yet */}
      {checkingInteractions && !result && inputMode !== 'ideas' && (
        <div className="space-y-4" aria-hidden="true">
          <div className="h-32 animate-pulse rounded-xl border border-slate-200 bg-white p-6" />
          <div className="h-32 animate-pulse rounded-xl border border-slate-200 bg-white p-6" />
        </div>
      )}

      {/* Results section (visually distinguishes previous results from pending updates) */}
      {result && inputMode !== 'ideas' && (
        <section
          className={`space-y-4 transition-opacity ${
            checkingInteractions ? 'opacity-50 pointer-events-none' : 'opacity-100'
          }`}
          aria-live="polite"
        >
          {checkingInteractions && (
            <p className="text-xs font-medium text-slate-500">
              Showing previous results while updating…
            </p>
          )}

          {/* Compact summary of items checked + unrecognized/incomplete notice */}
          <div className="rounded-xl border border-slate-200 bg-white px-5 py-3.5 space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-xs text-slate-600">
                <span className="font-semibold text-slate-800">Items checked:</span>{' '}
                {result.checkedItems.join(', ')}
                {result.cacheHit ? ' · Reused unchanged check' : ''}
              </p>
            </div>

            {result.unrecognizedItems && result.unrecognizedItems.length > 0 && (
              <p className="text-xs text-amber-800">
                <span className="font-semibold">Limited or unrecognized items:</span>{' '}
                {result.unrecognizedItems.join(', ')}
                {result.incompleteChecks && result.incompleteChecks.length > 0
                  ? ` — ${result.incompleteChecks[0]}`
                  : ''}
              </p>
            )}

            {result.profileContextNotes && result.profileContextNotes.length > 0 && (
              <div className="border-t border-slate-100 pt-2 text-xs text-slate-700 space-y-1">
                <span className="font-semibold text-[#0F766E]">Based on your profile: </span>
                <span>{result.profileContextNotes.join(' ')}</span>
              </div>
            )}

            {result.clarificationQuestion && (
              <p className="text-xs text-slate-600 italic">{result.clarificationQuestion}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
                {distinctFindings.length > 0 ? (
                  <>
                    <AlertTriangle
                      className={`h-5 w-5 shrink-0 ${
                        (
                          OUTCOME_STYLE[distinctFindings[0].finding.outcome] ??
                          OUTCOME_STYLE.not_enough_evidence
                        ).textClass
                      }`}
                      aria-hidden="true"
                    />
                    <span>{formatFindingCountTitle(distinctFindings.length)}</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2
                      className="h-5 w-5 shrink-0 text-[#16A34A]"
                      aria-hidden="true"
                    />
                    <span>Check complete</span>
                  </>
                )}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {pairwiseMatrix.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowMatrix((m) => !m)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Grid className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {showMatrix ? 'Hide summary of interactions' : 'Summary of interactions'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  onAskPharmacist(
                    `Question about ${result.checkedItems.join(', ')}`,
                    `I checked ${result.checkedItems.join(', ')} against my medicines. Result: ${result.summaryHeadline}. Can you confirm what is safest for me?`
                  )
                }
                className="inline-flex min-h-[38px] items-center rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                Send a question to your pharmacist
              </button>
            </div>
          </div>

          {/* Secondary pairwise matrix (hidden by default) */}
          {showMatrix && pairwiseMatrix.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-5">
              <h3 className="text-base font-semibold text-slate-900">Summary of interactions</h3>
              <table className="mt-3 w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="py-2 pr-4 font-medium">Your medicine</th>
                    <th className="py-2 pr-4 font-medium">Checked item</th>
                    <th className="py-2 font-medium">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pairwiseMatrix.map((cell, idx) => {
                    const cellStyle =
                      OUTCOME_STYLE[cell.outcome] ?? OUTCOME_STYLE.not_enough_evidence;
                    return (
                      <tr key={`${cell.itemA}_${cell.itemB}_${idx}`}>
                        <td className="py-2.5 pr-4 font-medium text-slate-900">{cell.itemA}</td>
                        <td className="py-2.5 pr-4 text-slate-700">{cell.itemB}</td>
                        <td className={`py-2.5 font-medium ${cellStyle.textClass}`}>
                          {cell.shortLabel}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Actionable finding cards OR clear-state message */}
          {distinctFindings.length === 0 ? (
            <div className="rounded-xl border border-emerald-200 border-l-4 border-l-[#16A34A] bg-white p-6">
              <div className="flex items-start gap-3">
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-[#16A34A]"
                  aria-hidden="true"
                />
                <div>
                  <p className="text-base font-semibold text-slate-900">
                    {CLEAR_NO_CONCERNS_MESSAGE}
                  </p>
                  <p className="mt-1 text-sm text-slate-600 prose-measure">
                    {result.evidenceNotice}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {distinctFindings.map((item) => (
                <FindingCard key={item.finding.id} item={item} />
              ))}
            </div>
          )}

          {/* Optional explicit "Mark as eaten" action ONLY after reviewing a meal photo */}
          {lastCheckFromPhoto && (
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              {eatenMealSaved ? (
                <div role="status" className="flex items-center gap-2 text-sm font-medium text-[#15803D]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Saved to your confirmed meals ({eatenDate} at {formatTime12h(eatenTime)}).
                  </span>
                </div>
              ) : !markEatenOpen ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">Did you eat this meal?</p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Checking a meal does not log it as eaten. Record when you actually ate it to help MedClarity learn your usual routine.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const nowTime = getLocalTimeHHMM();
                      setEatenDate(getLocalTodayDate());
                      setEatenTime(nowTime);
                      setEatenSlot(inferSlot(nowTime));
                      setMarkEatenOpen(true);
                    }}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#0F766E] bg-white px-4 py-2 text-xs font-semibold text-[#0F766E] hover:bg-[#0F766E]/5 whitespace-nowrap"
                  >
                    <Utensils className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Mark as eaten</span>
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSaveEatenMeal} className="space-y-4">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">Record when you ate this meal</p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Ingredients: {(mealIngredientNames.length > 0 ? mealIngredientNames : result.checkedItems).join(', ')}
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="text-xs font-medium text-slate-700">
                      Date eaten
                      <input
                        type="date"
                        required
                        max={getLocalTodayDate()}
                        value={eatenDate}
                        onChange={(e) => setEatenDate(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-tabular"
                      />
                    </label>
                    <label className="text-xs font-medium text-slate-700">
                      Time eaten
                      <input
                        type="time"
                        required
                        value={eatenTime}
                        onChange={(e) => {
                          setEatenTime(e.target.value);
                          setEatenSlot(inferSlot(e.target.value));
                        }}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono-tabular"
                      />
                    </label>
                    <label className="text-xs font-medium text-slate-700">
                      Meal
                      <select
                        value={eatenSlot}
                        onChange={(e) => setEatenSlot(e.target.value as MealSlot)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="breakfast">Breakfast</option>
                        <option value="lunch">Lunch</option>
                        <option value="dinner">Dinner</option>
                        <option value="snack">Snack</option>
                      </select>
                    </label>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setMarkEatenOpen(false)}
                      className="text-xs font-medium text-slate-600 hover:text-slate-900 px-3 py-2"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingEatenMeal}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0F766E] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60"
                    >
                      {savingEatenMeal && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>Save eaten meal</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </section>
      )}

      {/* Check history side panel */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/35"
          role="dialog"
          aria-modal="true"
          aria-labelledby="check-history-title"
          onClick={() => setHistoryOpen(false)}
        >
          <aside
            className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-5">
              <div>
                <h2
                  id="check-history-title"
                  className="text-xl font-semibold text-slate-900"
                >
                  Check history
                </h2>
                <p className="mt-1 text-sm text-slate-600">Your previous interaction checks</p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                aria-label="Close check history"
                className="-mr-1 -mt-1 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="border-b border-slate-200 px-6 py-3.5">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search history"
                  aria-label="Search check history"
                  className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-6">
              {filteredHistory.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-sm font-medium text-slate-700">
                    {checks.length === 0
                      ? 'No interaction checks saved yet.'
                      : 'No matching checks found.'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {checks.length === 0
                      ? 'Your past food, drink, and medicine checks will appear here.'
                      : 'Try a different search term.'}
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-slate-200">
                  {filteredHistory.map((chk) => (
                      <li key={chk.id} className="py-5">
                        <p className="text-base font-semibold text-slate-900">
                          {chk.queryItems.join(', ')}
                        </p>
                        <p className="mt-1 text-xs text-slate-500 font-mono-tabular">
                          {formatCheckHistoryTimestamp(chk.checkDate, chk.createdAt)}
                        </p>

                        <div className="mt-3.5 flex items-center justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => handleViewSavedCheck(chk)}
                            className="text-sm font-medium text-[#0F766E] underline underline-offset-4 hover:text-[#0D5F59]"
                          >
                            View saved results
                          </button>

                          <button
                            type="button"
                            onClick={() => handleCheckAgain(chk)}
                            className="inline-flex min-h-[34px] items-center rounded-lg border border-[#0F766E]/60 bg-white px-3.5 py-1.5 text-xs font-medium text-[#0F766E] hover:bg-[#0F766E]/[0.06] whitespace-nowrap"
                          >
                            Check again
                          </button>
                        </div>
                      </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border-t border-slate-200 px-6 py-4">
              <p className="text-xs text-slate-500 leading-relaxed">
                Saved results reflect your medicines at the time of the check.
              </p>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
