import Database from 'better-sqlite3';
import { Type } from '@google/genai';
import crypto from 'crypto';
import type {
  AvailableGroceryItem,
  ConsultationNote,
  LlmExecutionType,
  MealIdeasResponse,
  MealSlot,
  Medication,
  PatientAllergy,
  PatientMemory,
  RecipeIdea,
} from '../shared/types.ts';
import { getAgentConfig, getAiExecutionMode } from './agentConfig.ts';
import { logLlmUsage } from './agentDb.ts';
import {
  CLEAR_NO_CONCERNS_MESSAGE,
  runDeterministicSafetyCheckOnly,
} from './checker.ts';
import { GEMINI_MODEL, getGeminiClient, withTransientRetry } from './gemini.ts';

const SUGGESTED_DIETARY_OPTIONS = [
  'No special restrictions',
  'Low sodium',
  'Heart-healthy',
  'Vegetarian',
  'Dairy-free',
  'Gluten-free',
  'Quick 20-minute meals',
];

interface DraftRecipeCandidate {
  id: string;
  title: string;
  description: string;
  mealType: MealSlot;
  prepMinutes: number;
  ingredientsFromPantry: string[];
  pantryStaples: string[];
  steps: string[];
}

function buildDemoRecipeCandidates(availableNames: string[], mealTypeFilter?: MealSlot | 'any'): DraftRecipeCandidate[] {
  const lowerSet = availableNames.map((n) => n.toLowerCase());
  const pickMatching = (keywords: string[], fallback: string[]): string[] => {
    const matched = availableNames.filter((n) =>
      keywords.some((kw) => n.toLowerCase().includes(kw))
    );
    return matched.length > 0 ? matched : fallback;
  };

  const has = (kw: string) => lowerSet.some((n) => n.includes(kw));

  const pool: DraftRecipeCandidate[] = [
    {
      id: `rcp_${crypto.randomUUID().slice(0, 8)}`,
      title: has('salmon') ? 'Herb-Baked Salmon with Rice & Broccoli' : 'Simple Baked Protein & Veggie Bowl',
      description: 'A gentle, balanced dinner built around your confirmed groceries with steady seasoning.',
      mealType: 'dinner',
      prepMinutes: 25,
      ingredientsFromPantry: pickMatching(
        ['salmon', 'chicken', 'rice', 'broccoli', 'carrot', 'olive oil'],
        availableNames.slice(0, 3)
      ),
      pantryStaples: ['Olive oil', 'Lemon juice', 'Black pepper', 'Dried thyme'],
      steps: [
        'Heat the oven to 400°F (200°C) and line a sheet pan.',
        'Toss vegetables with olive oil, lemon juice, and herbs, then roast alongside your protein for 15–18 minutes.',
        'Serve warm over cooked rice or grains.',
      ],
    },
    {
      id: `rcp_${crypto.randomUUID().slice(0, 8)}`,
      title: has('oat') ? 'Warm Berry Oatmeal Bowl' : 'Simple Morning Fruit & Grain Bowl',
      description: 'An easy, fiber-rich breakfast that pairs cleanly with a steady morning medicine schedule.',
      mealType: 'breakfast',
      prepMinutes: 10,
      ingredientsFromPantry: pickMatching(
        ['oat', 'blueberr', 'berr', 'banana', 'apple', 'yogurt'],
        availableNames.slice(0, 2)
      ),
      pantryStaples: ['Water', 'Cinnamon'],
      steps: [
        'Simmer rolled oats in plain water for 5–7 minutes until tender.',
        'Top with fresh berries and a pinch of cinnamon.',
        'If adding dairy or fortified milk, remember any morning thyroid medicine spacing.',
      ],
    },
    {
      id: `rcp_${crypto.randomUUID().slice(0, 8)}`,
      title: has('chicken') ? 'One-Pan Lemon Chicken & Carrots' : 'Quick Skillet Veggie & Grain Toss',
      description: 'Straightforward weekday lunch or dinner using pantry ingredients you already confirmed.',
      mealType: 'lunch',
      prepMinutes: 20,
      ingredientsFromPantry: pickMatching(
        ['chicken', 'carrot', 'rice', 'broccoli', 'spinach', 'olive oil'],
        availableNames.slice(0, 3)
      ),
      pantryStaples: ['Olive oil', 'Garlic powder', 'Lemon juice'],
      steps: [
        'Slice protein and vegetables into bite-sized pieces.',
        'Sauté in a tablespoon of olive oil over medium heat until cooked through (10–12 minutes).',
        'Finish with lemon juice and serve warm.',
      ],
    },
  ];

  // If user happens to have grapefruit or yogurt/milk in pantry, include a candidate that tests
  // screening honestly so avoid conflicts get filtered out and spacing notes appear accurately.
  if (has('grapefruit')) {
    pool.push({
      id: `rcp_${crypto.randomUUID().slice(0, 8)}`,
      title: 'Citrus Grapefruit Breakfast Parfait',
      description: 'Fresh grapefruit sections over yogurt and oats.',
      mealType: 'breakfast',
      prepMinutes: 5,
      ingredientsFromPantry: pickMatching(['grapefruit', 'yogurt', 'oat'], ['Grapefruit']),
      pantryStaples: ['Honey'],
      steps: ['Peel grapefruit and layer with oats.'],
    });
  }

  if (mealTypeFilter && mealTypeFilter !== 'any') {
    const filtered = pool.filter((r) => r.mealType === mealTypeFilter);
    return filtered.length > 0 ? filtered : pool;
  }
  return pool;
}

/**
 * Generates meal ideas strictly grounded in patient-confirmed available groceries,
 * dietary preferences, allergies, medicines, and pharmacist guidance.
 * EVERY complete recipe is screened through the shared deterministic Interaction Checker
 * before display; recipes with `avoid` or recorded allergy conflicts are filtered out.
 */
export async function generateMealIdeas(params: {
  db?: Database.Database;
  profileId: string;
  availableGroceries: AvailableGroceryItem[];
  dietaryPreferences: string[];
  allergies: PatientAllergy[];
  medications: Medication[];
  notes: ConsultationNote[];
  memories: PatientMemory[];
  mealType?: MealSlot | 'any';
  forceMode?: 'live' | 'demo';
}): Promise<MealIdeasResponse> {
  const startedMs = Date.now();
  const cfg = getAgentConfig();
  const activeMode = params.forceMode ?? getAiExecutionMode();
  const availableNames = params.availableGroceries
    .filter((g) => g.status === 'available')
    .map((g) => g.displayName);

  const missingDietaryQuestion =
    params.dietaryPreferences.length === 0
      ? 'Do you have any dietary preferences or food restrictions (like vegetarian, low-sodium, or dairy-free)? Tell us so we can tailor ideas—we will not guess restrictions you have not mentioned.'
      : null;

  if (availableNames.length === 0) {
    return {
      recipes: [],
      missingDietaryQuestion,
      suggestedPreferenceOptions: SUGGESTED_DIETARY_OPTIONS,
      usedAvailableGroceries: [],
      excludedRecipeCount: 0,
      executionMode: 'deterministic_only',
    };
  }

  let candidates: DraftRecipeCandidate[] = [];
  let executionMode: LlmExecutionType = activeMode === 'demo' ? 'demo_fixture' : 'live';
  let inputTokens = 0;
  let outputTokens = 0;
  let thoughtTokens = 0;

  if (activeMode === 'demo') {
    candidates = buildDemoRecipeCandidates(availableNames, params.mealType);
  } else {
    try {
      const ai = getGeminiClient();
      const dietaryNotesFromPharmacy = params.notes
        .map((n) => `${n.title}: ${n.summary}`)
        .join(' | ')
        .slice(0, 600);

      const prompt = `Create 3 simple, practical meal ideas using ONLY these confirmed available groceries plus basic pantry staples (water, olive oil, black pepper, garlic, lemon, common herbs).
DO NOT invent dietary restrictions the patient did not list.
Avoid any listed allergies and avoid high-risk medication-food conflicts.

CONFIRMED AVAILABLE GROCERIES:
${availableNames.map((g) => `- ${g}`).join('\n')}

PATIENT DIETARY PREFERENCES:
${params.dietaryPreferences.length > 0 ? params.dietaryPreferences.join(', ') : '(None specified — do not assume restrictions)'}

PATIENT ALLERGIES (MUST AVOID):
${params.allergies.length > 0 ? params.allergies.map((a) => `${a.substance} (${a.severity})`).join(', ') : '(None recorded)'}

ACTIVE MEDICINES (for awareness; every recipe will also be screened deterministically):
${params.medications.map((m) => `${m.name} ${m.strength}`).join(', ') || '(None)'}

DOCUMENTED PHARMACY GUIDANCE:
${dietaryNotesFromPharmacy || '(None)'}

REQUESTED MEAL TYPE: ${params.mealType ?? 'any'}`;

      const response = await withTransientRetry(
        () =>
          ai.models.generateContent({
            model: GEMINI_MODEL,
            contents: prompt.slice(0, cfg.maxInputChars),
            config: {
              maxOutputTokens: cfg.mealIdeasMaxOutputTokens,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  recipes: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        title: { type: Type.STRING },
                        description: { type: Type.STRING },
                        mealType: {
                          type: Type.STRING,
                          enum: ['breakfast', 'lunch', 'dinner', 'snack'],
                        },
                        prepMinutes: { type: Type.NUMBER },
                        ingredientsFromPantry: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        pantryStaples: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        steps: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                      },
                      required: [
                        'title',
                        'description',
                        'mealType',
                        'prepMinutes',
                        'ingredientsFromPantry',
                        'pantryStaples',
                        'steps',
                      ],
                    },
                  },
                },
                required: ['recipes'],
              },
            },
          }),
        cfg.maxRetries + 1
      );

      const um = response.usageMetadata;
      inputTokens = um?.promptTokenCount ?? 0;
      outputTokens = um?.candidatesTokenCount ?? 0;
      thoughtTokens = um?.thoughtsTokenCount ?? 0;

      const parsed = JSON.parse((response.text ?? '{"recipes":[]}').trim()) as {
        recipes?: Array<Omit<DraftRecipeCandidate, 'id'>>;
      };
      candidates = (parsed.recipes ?? []).slice(0, 4).map((r) => ({
        id: `rcp_${crypto.randomUUID().slice(0, 8)}`,
        title: String(r.title ?? '').trim(),
        description: String(r.description ?? '').trim(),
        mealType: (['breakfast', 'lunch', 'dinner', 'snack'].includes(String(r.mealType))
          ? r.mealType
          : 'dinner') as MealSlot,
        prepMinutes: Math.max(5, Math.min(90, Number(r.prepMinutes ?? 20))),
        ingredientsFromPantry: Array.isArray(r.ingredientsFromPantry)
          ? r.ingredientsFromPantry.map((x) => String(x).trim()).filter(Boolean)
          : [],
        pantryStaples: Array.isArray(r.pantryStaples)
          ? r.pantryStaples.map((x) => String(x).trim()).filter(Boolean)
          : [],
        steps: Array.isArray(r.steps)
          ? r.steps.map((x) => String(x).trim()).filter(Boolean).slice(0, 5)
          : [],
      }));
    } catch {
      executionMode = 'deterministic_only';
      candidates = buildDemoRecipeCandidates(availableNames, params.mealType);
    }
  }

  // Mandatory deterministic screening of EVERY complete recipe ingredient list
  const screenedRecipes: RecipeIdea[] = [];
  let excludedRecipeCount = 0;

  for (const cand of candidates) {
    if (!cand.title) continue;
    const allIngredients = Array.from(
      new Set([...cand.ingredientsFromPantry, ...cand.pantryStaples].filter(Boolean))
    );
    const check = runDeterministicSafetyCheckOnly({
      activeMedications: params.medications,
      allergies: params.allergies,
      memories: params.memories,
      queryItems: allIngredients,
    });

    // Exclude any recipe with an 'avoid' interaction or recorded allergy conflict
    const hasAvoid = check.findings.some((f) => f.outcome === 'avoid');
    if (hasAvoid) {
      excludedRecipeCount += 1;
      continue;
    }

    const screeningSummary =
      check.findings.length === 0
        ? CLEAR_NO_CONCERNS_MESSAGE
        : check.findings.map((f) => f.headline).join(' · ');

    screenedRecipes.push({
      id: cand.id,
      title: cand.title,
      description: cand.description,
      mealType: cand.mealType,
      prepMinutes: cand.prepMinutes,
      ingredientsFromPantry: cand.ingredientsFromPantry,
      pantryStaples: cand.pantryStaples,
      allIngredients,
      steps: cand.steps,
      screeningOutcome: check.overallOutcome,
      screeningNotes: check.findings,
      screeningSummary,
    });
  }

  if (params.db) {
    logLlmUsage(params.db, {
      workflowName: 'meal_ideas',
      profileId: params.profileId,
      model: GEMINI_MODEL,
      executionMode,
      inputTokens,
      outputTokens,
      thoughtTokens,
      latencyMs: Date.now() - startedMs,
    });
  }

  return {
    recipes: screenedRecipes,
    missingDietaryQuestion,
    suggestedPreferenceOptions: SUGGESTED_DIETARY_OPTIONS,
    usedAvailableGroceries: availableNames,
    excludedRecipeCount,
    executionMode,
  };
}
