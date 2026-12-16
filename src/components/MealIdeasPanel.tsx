import {
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  Plus,
  Receipt,
  Sparkles,
  Trash2,
  Upload,
  Utensils,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  AvailableGroceryItem,
  GroceryReceipt,
  MealIdeasResponse,
  MealSlot,
  PatientAllergy,
  ProfileBundle,
  RecipeIdea,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { getLocalTimeHHMM, getLocalTodayDate } from '../lib/dateTime.ts';

interface MealIdeasPanelProps {
  profileId: string;
  allergies: PatientAllergy[];
  dietaryPreferences: string[];
  groceryReceipts: GroceryReceipt[];
  availableGroceries: AvailableGroceryItem[];
  onBundleUpdated: (bundle: ProfileBundle) => void;
}

interface DraftReviewItem {
  key: string;
  displayName: string;
  sourceReceiptItemIds: string[];
  keep: boolean;
}

const PREF_CHOICES = [
  'Low sodium',
  'Heart-healthy',
  'Vegetarian',
  'Dairy-free',
  'Gluten-free',
  'Quick 20-minute meals',
];

const DIETARY_STYLE_RE =
  /^(no special restrictions|low sodium|heart[- ]healthy|vegetarian|vegan|pescatarian|dairy[- ]free|gluten[- ]free|lactose[- ]free|sugar[- ]free|low[- ]carb|keto|halal|kosher|mediterranean|high[- ]protein|high[- ]fiber|soft foods|quick\b.*|20[- ]minute\b.*|low[- ]potassium)$/i;

export function MealIdeasPanel({
  profileId,
  allergies,
  dietaryPreferences,
  groceryReceipts,
  availableGroceries,
  onBundleUpdated,
}: MealIdeasPanelProps) {
  const receiptInputRef = useRef<HTMLInputElement | null>(null);
  const [extractingReceipts, setExtractingReceipts] = useState(false);
  const [receiptDrafts, setReceiptDrafts] = useState<DraftReviewItem[]>([]);
  const [receiptNote, setReceiptNote] = useState<string | null>(null);
  const [manualGroceryInput, setManualGroceryInput] = useState('');
  const [confirmingPantry, setConfirmingPantry] = useState(false);

  const [selectedPrefs, setSelectedPrefs] = useState<string[]>(dietaryPreferences);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsSavedMsg, setPrefsSavedMsg] = useState<string | null>(null);
  const [combinedInput, setCombinedInput] = useState('');
  const [deletingAllergyId, setDeletingAllergyId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedPrefs(dietaryPreferences);
  }, [profileId, dietaryPreferences]);

  const [mealType, setMealType] = useState<MealSlot | 'any'>('any');
  const [loadingIdeas, setLoadingIdeas] = useState(false);
  const [ideasResult, setIdeasResult] = useState<MealIdeasResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Explicit "I made & ate this" consumption state per recipe
  const [loggingRecipeId, setLoggingRecipeId] = useState<string | null>(null);
  const [eatenDate, setEatenDate] = useState(getLocalTodayDate());
  const [eatenTime, setEatenTime] = useState(getLocalTimeHHMM());
  const [savingMeal, setSavingMeal] = useState(false);
  const [loggedRecipes, setLoggedRecipes] = useState<Record<string, boolean>>({});

  const readFilesAsDataUrls = async (
    files: FileList
  ): Promise<Array<{ imageBase64: string; mimeType: string; receiptLabel: string }>> => {
    const list = Array.from(files).slice(0, 5);
    const out = [];
    for (const file of list) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
        reader.readAsDataURL(file);
      });
      out.push({
        imageBase64: dataUrl,
        mimeType: file.type || 'image/jpeg',
        receiptLabel: file.name.replace(/\.[^.]+$/, ''),
      });
    }
    return out;
  };

  const handleReceiptsSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setError(null);
    setExtractingReceipts(true);
    setReceiptNote(null);
    try {
      const prepared = await readFilesAsDataUrls(files);
      const resp = await api.extractGroceryReceipts(profileId, {
        receipts: prepared,
        receiptDate: getLocalTodayDate(),
      });
      onBundleUpdated(resp.bundle);

      // Combine and deduplicate newly extracted receipt items into one editable review list
      const byKey = new Map<string, DraftReviewItem>();
      for (const existing of receiptDrafts) {
        byKey.set(existing.key, existing);
      }
      for (const r of resp.receipts) {
        for (const item of r.receipt.items) {
          const prev = byKey.get(item.canonicalKey);
          if (!prev) {
            byKey.set(item.canonicalKey, {
              key: item.canonicalKey,
              displayName: item.normalizedName || item.rawName,
              sourceReceiptItemIds: [item.id],
              keep: true,
            });
          } else {
            prev.sourceReceiptItemIds = Array.from(
              new Set([...prev.sourceReceiptItemIds, item.id])
            );
          }
        }
      }
      setReceiptDrafts(Array.from(byKey.values()));
      setReceiptNote(
        resp.receipts[0]?.note ||
          'Review purchased items below, edit or remove anything used up, then confirm what you have on hand.'
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not read receipt photo.');
    } finally {
      setExtractingReceipts(false);
      e.target.value = '';
    }
  };

  const handleConfirmDrafts = async () => {
    const chosen = receiptDrafts
      .filter((d) => d.keep && d.displayName.trim())
      .map((d) => ({
        displayName: d.displayName.trim(),
        sourceReceiptItemIds: d.sourceReceiptItemIds,
      }));
    if (chosen.length === 0) {
      setError('Select at least one grocery item to confirm as currently available.');
      return;
    }
    setConfirmingPantry(true);
    setError(null);
    try {
      const resp = await api.confirmAvailableGroceries(profileId, chosen);
      onBundleUpdated(resp.bundle);
      setReceiptDrafts([]);
      setReceiptNote(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save available groceries.');
    } finally {
      setConfirmingPantry(false);
    }
  };

  const handleAddManualGrocery = async (e: React.FormEvent) => {
    e.preventDefault();
    const parts = manualGroceryInput
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    setConfirmingPantry(true);
    setError(null);
    try {
      const resp = await api.confirmAvailableGroceries(
        profileId,
        parts.map((displayName) => ({ displayName }))
      );
      onBundleUpdated(resp.bundle);
      setManualGroceryInput('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not add grocery item.');
    } finally {
      setConfirmingPantry(false);
    }
  };

  const handleMarkGroceryUsedUp = async (item: AvailableGroceryItem) => {
    setError(null);
    try {
      const resp = await api.updateAvailableGrocery(profileId, item.id, { status: 'used_up' });
      onBundleUpdated(resp.bundle);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update grocery item.');
    }
  };

  const saveDietaryPrefsList = async (nextPrefs: string[], msg = 'Saved.') => {
    setSelectedPrefs(nextPrefs);
    setSavingPrefs(true);
    setError(null);
    try {
      const resp = await api.updateDietaryPreferences(profileId, nextPrefs);
      onBundleUpdated(resp.bundle);
      setPrefsSavedMsg(msg);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save preferences.');
    } finally {
      setSavingPrefs(false);
    }
  };

  const togglePref = async (pref: string) => {
    setPrefsSavedMsg(null);
    const next = selectedPrefs.includes(pref)
      ? selectedPrefs.filter((p) => p !== pref)
      : [...selectedPrefs, pref];
    await saveDietaryPrefsList(next);
  };

  const handleAddCombinedPreferenceOrAllergy = async (e: React.FormEvent) => {
    e.preventDefault();
    const parts = combinedInput
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;

    setSavingPrefs(true);
    setError(null);
    setPrefsSavedMsg(null);

    try {
      let nextPrefs = [...selectedPrefs];
      let prefsChanged = false;
      let latestBundle: ProfileBundle | null = null;

      for (const rawItem of parts) {
        const isExplicitAllergy = /^(allergic to|allergy:?|avoid|no)\s+/i.test(rawItem);
        const cleaned = rawItem.replace(/^(allergic to|allergy:?|avoid|no)\s+/i, '').trim();
        if (!cleaned) continue;

        if (!isExplicitAllergy && DIETARY_STYLE_RE.test(cleaned)) {
          const matchedChoice =
            PREF_CHOICES.find((c) => c.toLowerCase() === cleaned.toLowerCase()) ?? cleaned;
          if (!nextPrefs.some((p) => p.toLowerCase() === matchedChoice.toLowerCase())) {
            nextPrefs.push(matchedChoice);
            prefsChanged = true;
          }
        } else {
          const resp = await api.addAllergy(profileId, {
            substance: cleaned,
            severity: 'moderate',
            provenance: 'patient_confirmed',
          });
          latestBundle = resp.bundle;
        }
      }

      if (prefsChanged) {
        const resp = await api.updateDietaryPreferences(profileId, nextPrefs);
        latestBundle = resp.bundle;
        setSelectedPrefs(nextPrefs);
      }

      if (latestBundle) {
        onBundleUpdated(latestBundle);
      }
      setCombinedInput('');
      setPrefsSavedMsg('Saved.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save preference or allergy.');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleRemoveAllergy = async (allergyId: string) => {
    setDeletingAllergyId(allergyId);
    setError(null);
    setPrefsSavedMsg(null);
    try {
      const resp = await api.deleteAllergy(profileId, allergyId);
      onBundleUpdated(resp.bundle);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not remove allergy.');
    } finally {
      setDeletingAllergyId(null);
    }
  };

  const handleGenerateIdeas = async () => {
    if (loadingIdeas) return;
    setLoadingIdeas(true);
    setError(null);
    try {
      const resp = await api.generateMealIdeas(profileId, mealType);
      setIdeasResult(resp);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not generate meal ideas.');
    } finally {
      setLoadingIdeas(false);
    }
  };

  const handleConfirmRecipeEaten = async (recipe: RecipeIdea) => {
    setSavingMeal(true);
    setError(null);
    try {
      const resp = await api.addConfirmedMeal(profileId, {
        mealLabel: recipe.title,
        confirmedIngredients: recipe.allIngredients,
        mealSlot: recipe.mealType,
        eatenDate,
        eatenTime,
        sourceRecipeId: recipe.id,
        clientToday: getLocalTodayDate(),
      });
      onBundleUpdated(resp.bundle);
      setLoggedRecipes((prev) => ({ ...prev, [recipe.id]: true }));
      setLoggingRecipeId(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not log confirmed meal.');
    } finally {
      setSavingMeal(false);
    }
  };

  const customDietaryPrefs = selectedPrefs.filter(
    (p) => !PREF_CHOICES.some((c) => c.toLowerCase() === p.toLowerCase())
  );

  return (
    <div className="mt-5 space-y-6">
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-[#FEF2F2] px-4 py-3 text-sm text-slate-900"
        >
          {error}
        </div>
      )}

      {/* Step 1: Upload receipts or add items directly */}
      <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">1. Your available groceries</h3>
            <p className="text-xs text-slate-600">
              {groceryReceipts.length > 0
                ? `${groceryReceipts.length} receipt${groceryReceipts.length === 1 ? '' : 's'} uploaded · ${availableGroceries.length} confirmed available`
                : 'Upload grocery receipts or type items you have on hand.'}
            </p>
          </div>

          <div>
            <input
              ref={receiptInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="hidden"
              onChange={handleReceiptsSelected}
            />
            <button
              type="button"
              disabled={extractingReceipts}
              onClick={() => receiptInputRef.current?.click()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
            >
              {extractingReceipts ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#0F766E]" aria-hidden="true" />
              ) : (
                <Upload className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{extractingReceipts ? 'Reading receipts…' : 'Upload grocery receipts'}</span>
            </button>
          </div>
        </div>

        {/* Editable combined receipt review before confirming availability */}
        {receiptDrafts.length > 0 && (
          <div className="rounded-lg border border-teal-200 bg-white p-4 space-y-3">
            <div className="flex items-start gap-2">
              <Receipt className="mt-0.5 h-4 w-4 shrink-0 text-[#0F766E]" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Review purchased items & confirm what you still have
                </p>
                {receiptNote && <p className="mt-0.5 text-xs text-slate-600">{receiptNote}</p>}
              </div>
            </div>

            <ul className="space-y-2">
              {receiptDrafts.map((item, idx) => (
                <li key={item.key} className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={item.keep}
                    onChange={(e) =>
                      setReceiptDrafts((prev) =>
                        prev.map((d, i) => (i === idx ? { ...d, keep: e.target.checked } : d))
                      )
                    }
                    aria-label={`Include ${item.displayName}`}
                    className="h-4 w-4 accent-[#0F766E]"
                  />
                  <input
                    type="text"
                    value={item.displayName}
                    onChange={(e) =>
                      setReceiptDrafts((prev) =>
                        prev.map((d, i) =>
                          i === idx ? { ...d, displayName: e.target.value } : d
                        )
                      )
                    }
                    aria-label="Grocery item name"
                    className="min-h-[36px] flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                  />
                </li>
              ))}
            </ul>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReceiptDrafts([])}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 px-2 py-1"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmingPantry}
                onClick={handleConfirmDrafts}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0F766E] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60"
              >
                {confirmingPantry && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Confirm available groceries</span>
              </button>
            </div>
          </div>
        )}

        {/* Quick manual add to confirmed available groceries */}
        <form onSubmit={handleAddManualGrocery} className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={manualGroceryInput}
            onChange={(e) => setManualGroceryInput(e.target.value)}
            placeholder="Add groceries you have on hand (e.g., salmon, brown rice, broccoli, oats)"
            aria-label="Add available groceries"
            className="min-h-[40px] flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!manualGroceryInput.trim() || confirmingPantry}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add to pantry</span>
          </button>
        </form>

        {/* Confirmed available pantry list */}
        {availableGroceries.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1" aria-label="Confirmed available groceries">
            {availableGroceries.map((item) => (
              <span
                key={item.id}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800"
              >
                <span>{item.displayName}</span>
                <button
                  type="button"
                  onClick={() => handleMarkGroceryUsedUp(item)}
                  aria-label={`Mark ${item.displayName} used up`}
                  title="Mark used up"
                  className="text-slate-400 hover:text-slate-700"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Step 2: Combined dietary preferences & saved allergies */}
      <div className="space-y-3.5 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            2. Dietary preferences &amp; allergies{' '}
            <span className="font-normal text-slate-500">
              (
              {dietaryPreferences.length + allergies.length === 0
                ? 'not set yet'
                : `${dietaryPreferences.length + allergies.length} saved`}
              )
            </span>
          </h3>
          {prefsSavedMsg && (
            <span role="status" className="text-xs font-medium text-[#15803D]">
              {prefsSavedMsg}
            </span>
          )}
        </div>

        {/* Unified input for adding any dietary preference or allergy */}
        <form
          onSubmit={handleAddCombinedPreferenceOrAllergy}
          className="flex flex-col gap-2 sm:flex-row"
        >
          <input
            type="text"
            value={combinedInput}
            onChange={(e) => setCombinedInput(e.target.value)}
            placeholder="Add a dietary preference or allergy (e.g., low sodium, peanuts, shellfish)"
            aria-label="Add dietary preference or allergy"
            className="min-h-[40px] flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!combinedInput.trim() || savingPrefs}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            {savingPrefs ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Add</span>
          </button>
        </form>

        {/* Quick preference chips + saved allergies & custom preferences */}
        <div className="flex flex-wrap gap-2">
          {allergies.map((allergy) => (
            <span
              key={allergy.id}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-[#FFFBEB] px-2.5 py-1 text-xs font-medium text-amber-900"
            >
              <span>Allergy: {allergy.substance}</span>
              {allergy.provenance !== 'pharmacy_record' && (
                <button
                  type="button"
                  disabled={deletingAllergyId === allergy.id}
                  onClick={() => handleRemoveAllergy(allergy.id)}
                  aria-label={`Remove ${allergy.substance} allergy`}
                  className="text-amber-700 hover:text-amber-950 disabled:opacity-50"
                >
                  {deletingAllergyId === allergy.id ? (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              )}
            </span>
          ))}

          {customDietaryPrefs.map((pref) => (
            <span
              key={pref}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#0F766E] bg-[#0F766E]/10 px-2.5 py-1 text-xs font-medium text-[#0F766E]"
            >
              <span>{pref}</span>
              <button
                type="button"
                disabled={savingPrefs}
                onClick={() => togglePref(pref)}
                aria-label={`Remove ${pref}`}
                className="text-[#0F766E] hover:text-[#0D5F59] disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </span>
          ))}

          {PREF_CHOICES.map((opt) => {
            const active = selectedPrefs.includes(opt);
            return (
              <button
                key={opt}
                type="button"
                disabled={savingPrefs}
                onClick={() => togglePref(opt)}
                aria-pressed={active}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? 'border-[#0F766E] bg-[#0F766E]/10 text-[#0F766E]'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {opt}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-3">
          <select
            value={mealType}
            onChange={(e) => setMealType(e.target.value as MealSlot | 'any')}
            aria-label="Meal type"
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800 focus:border-[#0F766E] focus:outline-none"
          >
            <option value="any">Any meal</option>
            <option value="breakfast">Breakfast</option>
            <option value="lunch">Lunch</option>
            <option value="dinner">Dinner</option>
            <option value="snack">Snack</option>
          </select>

          <button
            type="button"
            disabled={loadingIdeas || availableGroceries.length === 0}
            onClick={handleGenerateIdeas}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60 whitespace-nowrap"
          >
            {loadingIdeas ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{loadingIdeas ? 'Screening meal ideas…' : 'Get meal ideas'}</span>
          </button>
        </div>
      </div>

      {/* Screened Recipe Results */}
      {ideasResult && (
        <div className="space-y-4" aria-live="polite">
          {ideasResult.excludedRecipeCount > 0 && (
            <p className="text-xs text-slate-600">
              Filtered out {ideasResult.excludedRecipeCount} idea
              {ideasResult.excludedRecipeCount === 1 ? '' : 's'} with an avoid-together medicine or
              allergy conflict.
            </p>
          )}

          {ideasResult.recipes.length === 0 ? (
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
              No safe meal ideas matched your current pantry items. Try adding a few more available
              groceries.
            </p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {ideasResult.recipes.map((recipe) => {
                const isLogging = loggingRecipeId === recipe.id;
                const isLogged = Boolean(loggedRecipes[recipe.id]);
                const hasNotes = recipe.screeningNotes.length > 0;
                return (
                  <article
                    key={recipe.id}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 space-y-4"
                  >
                    <div className="space-y-3">
                      <div>
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                          <span className="capitalize font-medium">{recipe.mealType}</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            {recipe.prepMinutes} min
                          </span>
                        </div>
                        <h4 className="mt-1 text-base font-semibold text-slate-900">
                          {recipe.title}
                        </h4>
                        <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                          {recipe.description}
                        </p>
                      </div>

                      {/* Interaction Screening Result */}
                      <div
                        className={`rounded-lg border px-3 py-2 text-xs ${
                          hasNotes
                            ? 'border-amber-200 bg-[#FFFBEB] text-amber-900'
                            : 'border-emerald-200 bg-[#F0FDF4] text-[#15803D]'
                        }`}
                      >
                        <div className="flex items-start gap-1.5 font-medium">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{recipe.screeningSummary}</span>
                        </div>
                        {recipe.screeningNotes.map((note) => (
                          <p key={note.id} className="mt-1 text-slate-700">
                            {note.action}
                          </p>
                        ))}
                      </div>

                      <div className="text-xs text-slate-700 space-y-1">
                        <p>
                          <span className="font-semibold text-slate-900">From your groceries:</span>{' '}
                          {recipe.ingredientsFromPantry.join(', ')}
                        </p>
                        {recipe.pantryStaples.length > 0 && (
                          <p className="text-slate-600">
                            <span className="font-medium text-slate-700">Basic staples:</span>{' '}
                            {recipe.pantryStaples.join(', ')}
                          </p>
                        )}
                      </div>

                      {recipe.steps.length > 0 && (
                        <ol className="list-decimal pl-4 space-y-1 text-xs text-slate-600">
                          {recipe.steps.map((s, idx) => (
                            <li key={idx}>{s}</li>
                          ))}
                        </ol>
                      )}
                    </div>

                    {/* Optional explicit consumption logging */}
                    <div className="border-t border-slate-100 pt-3">
                      {isLogged ? (
                        <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#15803D]">
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Logged as eaten in your meal history.</span>
                        </p>
                      ) : isLogging ? (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-2 gap-2">
                            <label className="text-xs text-slate-700">
                              Date eaten
                              <input
                                type="date"
                                max={getLocalTodayDate()}
                                value={eatenDate}
                                onChange={(e) => setEatenDate(e.target.value)}
                                className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-xs font-mono-tabular"
                              />
                            </label>
                            <label className="text-xs text-slate-700">
                              Time eaten
                              <input
                                type="time"
                                value={eatenTime}
                                onChange={(e) => setEatenTime(e.target.value)}
                                className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-xs font-mono-tabular"
                              />
                            </label>
                          </div>
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setLoggingRecipeId(null)}
                              className="text-xs text-slate-600 hover:text-slate-900 px-2 py-1"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={savingMeal}
                              onClick={() => handleConfirmRecipeEaten(recipe)}
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md bg-[#0F766E] px-3 py-1 text-xs font-medium text-white hover:bg-[#0D5F59] disabled:opacity-60"
                            >
                              {savingMeal && <Loader2 className="h-3 w-3 animate-spin" />}
                              <span>Save eaten meal</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEatenDate(getLocalTodayDate());
                            setEatenTime(getLocalTimeHHMM());
                            setLoggingRecipeId(recipe.id);
                          }}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Utensils className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>I made &amp; ate this</span>
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
