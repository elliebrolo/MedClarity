import Database from 'better-sqlite3';
import { Type } from '@google/genai';
import crypto from 'crypto';
import type { LlmExecutionType, PhotoExtractedItem } from '../shared/types.ts';
import { getAgentConfig, getAiExecutionMode } from './agentConfig.ts';
import {
  getCachedImageExtraction,
  logLlmUsage,
  setCachedImageExtraction,
} from './agentDb.ts';
import { canonicalizeFoodItem } from './foodCanonical.ts';
import { GEMINI_MODEL, getGeminiClient, withTransientRetry } from './gemini.ts';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']);

export interface PhotoExtractionOutput {
  items: PhotoExtractedItem[];
  note: string;
  imageSha256: string;
  cacheHit: boolean;
  executionMode: LlmExecutionType;
}

export interface ReceiptExtractedLine {
  rawName: string;
  normalizedName: string;
  canonicalKey: string;
  quantityNote: string;
}

export interface ReceiptExtractionOutput {
  receiptLabel: string;
  items: ReceiptExtractedLine[];
  note: string;
  imageSha256: string;
  cacheHit: boolean;
  executionMode: LlmExecutionType;
}

function validateAndHashImage(imageBase64: string, mimeType: string): {
  cleanMime: string;
  base64Data: string;
  imageSha256: string;
} {
  const cleanMime = mimeType.toLowerCase().trim();
  if (!ALLOWED_IMAGE_MIMES.has(cleanMime)) {
    throw new Error('Please upload a JPG, PNG, or WebP photo.');
  }
  const base64Data = imageBase64.replace(/^data:[^;]+;base64,/, '').trim();
  if (!base64Data || base64Data.length > 10_000_000) {
    throw new Error('Photo is missing or larger than the 7 MB limit.');
  }
  const imageSha256 = crypto.createHash('sha256').update(base64Data).digest('hex');
  return { cleanMime, base64Data, imageSha256 };
}

/**
 * Analyzes a meal/bottle photo ONCE (cached by SHA-256 hash so identical re-uploads
 * consume 0 tokens; downstream interaction checking and meal confirmation reuse text only).
 * Photos are NEVER written to disk or database.
 */
export async function extractItemsFromPhoto(params: {
  imageBase64: string;
  mimeType: string;
  db?: Database.Database;
  profileId?: string;
  forceMode?: 'live' | 'demo';
}): Promise<PhotoExtractionOutput> {
  const startedMs = Date.now();
  const cfg = getAgentConfig();
  const { cleanMime, base64Data, imageSha256 } = validateAndHashImage(
    params.imageBase64,
    params.mimeType
  );
  const activeMode = params.forceMode ?? getAiExecutionMode();

  // Check image-hash cache first
  if (params.db) {
    const cached = getCachedImageExtraction<{ items: PhotoExtractedItem[]; note: string }>(
      params.db,
      'meal_photo',
      imageSha256
    );
    if (cached) {
      logLlmUsage(params.db, {
        workflowName: 'photo_extract',
        profileId: params.profileId,
        model: GEMINI_MODEL,
        executionMode: 'cache_hit',
        latencyMs: Date.now() - startedMs,
      });
      return {
        items: cached.items.map((it) => ({ ...it, id: `scan_${crypto.randomUUID().slice(0, 8)}` })),
        note: cached.note,
        imageSha256,
        cacheHit: true,
        executionMode: 'cache_hit',
      };
    }
  }

  // Demo Mode: saved realistic breakfast photo example (0 tokens)
  if (activeMode === 'demo') {
    const demoItems: PhotoExtractedItem[] = [
      {
        id: `scan_${crypto.randomUUID().slice(0, 8)}`,
        name: 'Coffee with milk',
        category: 'food',
        strengthOrAmount: '1 mug',
        needsReview: false,
        reviewReason: '',
        confirmed: false,
      },
      {
        id: `scan_${crypto.randomUUID().slice(0, 8)}`,
        name: 'Greek yogurt with berries',
        category: 'food',
        strengthOrAmount: '1 bowl',
        needsReview: false,
        reviewReason: '',
        confirmed: false,
      },
      {
        id: `scan_${crypto.randomUUID().slice(0, 8)}`,
        name: 'Oatmeal',
        category: 'food',
        strengthOrAmount: '1 serving',
        needsReview: false,
        reviewReason: '',
        confirmed: false,
      },
    ];
    const demoNote =
      'Demo mode (saved example): review, remove, or add ingredients below before checking.';
    if (params.db) {
      setCachedImageExtraction(params.db, 'meal_photo', imageSha256, {
        items: demoItems,
        note: demoNote,
      });
      logLlmUsage(params.db, {
        workflowName: 'photo_extract',
        profileId: params.profileId,
        model: GEMINI_MODEL,
        executionMode: 'demo_fixture',
        latencyMs: Date.now() - startedMs,
      });
    }
    return {
      items: demoItems,
      note: demoNote,
      imageSha256,
      cacheHit: false,
      executionMode: 'demo_fixture',
    };
  }

  const ai = getGeminiClient();
  const response = await withTransientRetry(
    () =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: cleanMime,
                data: base64Data,
              },
            },
            {
              text: `Inspect this photo of a meal, drink, food package, pill bottle, or supplement label.
Extract every readable food, drink, ingredient, medicine, or supplement you see.
Use plain language. If text is blurry, cut off, or an ingredient is uncertain, set needsReview to true and explain briefly in reviewReason (under 15 words).
If nothing is clearly visible, return an empty items list and a short helpful note.`,
            },
          ],
        },
        config: {
          maxOutputTokens: cfg.photoMaxOutputTokens,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    category: {
                      type: Type.STRING,
                      enum: ['medicine', 'supplement', 'food'],
                    },
                    strengthOrAmount: { type: Type.STRING },
                    needsReview: { type: Type.BOOLEAN },
                    reviewReason: { type: Type.STRING },
                  },
                  required: ['name', 'category', 'strengthOrAmount', 'needsReview', 'reviewReason'],
                },
              },
              note: { type: Type.STRING },
            },
            required: ['items', 'note'],
          },
        },
      }),
    cfg.maxRetries + 1
  );

  const rawText = (response.text ?? '{"items":[],"note":""}')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '');

  let parsed: {
    items?: Array<{
      name?: string;
      category?: 'medicine' | 'supplement' | 'food';
      strengthOrAmount?: string;
      needsReview?: boolean;
      reviewReason?: string;
    }>;
    note?: string;
  } = { items: [], note: '' };

  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = { items: [], note: '' };
  }

  const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
  const items: PhotoExtractedItem[] = rawItems
    .map((item) => ({
      id: `scan_${crypto.randomUUID().slice(0, 8)}`,
      name: String(item?.name ?? '').trim(),
      category:
        item?.category === 'medicine' ||
        item?.category === 'supplement' ||
        item?.category === 'food'
          ? item.category
          : ('food' as const),
      strengthOrAmount: String(item?.strengthOrAmount ?? '').trim(),
      needsReview: Boolean(item?.needsReview),
      reviewReason: String(item?.reviewReason ?? '').trim(),
      confirmed: false,
    }))
    .filter((item) => item.name.length > 0);

  const note =
    typeof parsed?.note === 'string' && parsed.note.trim()
      ? parsed.note.trim()
      : items.length > 0
      ? 'Review each ingredient below and remove or add anything before checking.'
      : 'We could not read any foods, drinks, or medicines in this photo. Try a closer, well-lit picture or add items manually.';

  if (params.db) {
    setCachedImageExtraction(params.db, 'meal_photo', imageSha256, { items, note });
    const um = response.usageMetadata;
    logLlmUsage(params.db, {
      workflowName: 'photo_extract',
      profileId: params.profileId,
      model: GEMINI_MODEL,
      executionMode: 'live',
      inputTokens: um?.promptTokenCount ?? 0,
      outputTokens: um?.candidatesTokenCount ?? 0,
      thoughtTokens: um?.thoughtsTokenCount ?? 0,
      latencyMs: Date.now() - startedMs,
    });
  }

  return {
    items,
    note,
    imageSha256,
    cacheHit: false,
    executionMode: 'live',
  };
}

/**
 * Extracts food/grocery items from a grocery receipt photo ONCE (cached by image SHA-256).
 * Non-food household items (paper towels, soap, tax, discounts) are filtered out.
 * Receipts NEVER count as consumed meals or confirmed availability until the patient confirms them.
 */
export async function extractGroceryReceiptItems(params: {
  imageBase64: string;
  mimeType: string;
  receiptLabel?: string;
  db?: Database.Database;
  profileId?: string;
  forceMode?: 'live' | 'demo';
}): Promise<ReceiptExtractionOutput> {
  const startedMs = Date.now();
  const cfg = getAgentConfig();
  const { cleanMime, base64Data, imageSha256 } = validateAndHashImage(
    params.imageBase64,
    params.mimeType
  );
  const activeMode = params.forceMode ?? getAiExecutionMode();

  if (params.db) {
    const cached = getCachedImageExtraction<{
      receiptLabel: string;
      items: ReceiptExtractedLine[];
      note: string;
    }>(params.db, 'grocery_receipt', imageSha256);
    if (cached) {
      logLlmUsage(params.db, {
        workflowName: 'receipt_extract',
        profileId: params.profileId,
        model: GEMINI_MODEL,
        executionMode: 'cache_hit',
        latencyMs: Date.now() - startedMs,
      });
      return {
        ...cached,
        imageSha256,
        cacheHit: true,
        executionMode: 'cache_hit',
      };
    }
  }

  if (activeMode === 'demo') {
    const demoRaw = [
      { rawName: 'SALMON FILLETS', quantityNote: '2 fillets' },
      { rawName: 'BROWN RICE', quantityNote: '1 bag' },
      { rawName: 'BROCCOLI CROWNS', quantityNote: '1 bunch' },
      { rawName: 'ROLLED OATS', quantityNote: '1 canister' },
      { rawName: 'BLUEBERRIES', quantityNote: '1 pint' },
      { rawName: 'CHICKEN BREAST', quantityNote: '1.5 lb' },
      { rawName: 'ROASTED CARROTS', quantityNote: '1 bag' },
      { rawName: 'OLIVE OIL', quantityNote: '1 bottle' },
    ];
    const items: ReceiptExtractedLine[] = demoRaw.map((r) => {
      const canon = canonicalizeFoodItem(r.rawName);
      return {
        rawName: r.rawName,
        normalizedName: canon.normalizedName,
        canonicalKey: canon.canonicalKey,
        quantityNote: r.quantityNote,
      };
    });
    const payload = {
      receiptLabel: params.receiptLabel?.trim() || 'Neighborhood Market Receipt (Demo)',
      items,
      note: 'Demo mode (saved example): edit, deduplicate, and confirm which items you still have at home.',
    };
    if (params.db) {
      setCachedImageExtraction(params.db, 'grocery_receipt', imageSha256, payload);
      logLlmUsage(params.db, {
        workflowName: 'receipt_extract',
        profileId: params.profileId,
        model: GEMINI_MODEL,
        executionMode: 'demo_fixture',
        latencyMs: Date.now() - startedMs,
      });
    }
    return {
      ...payload,
      imageSha256,
      cacheHit: false,
      executionMode: 'demo_fixture',
    };
  }

  const ai = getGeminiClient();
  const response = await withTransientRetry(
    () =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: cleanMime,
                data: base64Data,
              },
            },
            {
              text: `Extract ONLY edible food and beverage grocery items from this receipt photo.
Ignore tax, discounts, bags, toiletries, cleaning products, and store totals.
Expand abbreviations into plain English (e.g. "ORG BBY SPNCH" -> "Organic baby spinach").
Return the store name as receiptLabel if visible.`,
            },
          ],
        },
        config: {
          maxOutputTokens: cfg.photoMaxOutputTokens,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              receiptLabel: { type: Type.STRING },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    rawName: { type: Type.STRING },
                    quantityNote: { type: Type.STRING },
                  },
                  required: ['rawName', 'quantityNote'],
                },
              },
              note: { type: Type.STRING },
            },
            required: ['receiptLabel', 'items', 'note'],
          },
        },
      }),
    cfg.maxRetries + 1
  );

  const rawText = (response.text ?? '{"receiptLabel":"","items":[],"note":""}')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '');

  let parsed: {
    receiptLabel?: string;
    items?: Array<{ rawName?: string; quantityNote?: string }>;
    note?: string;
  } = {};
  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = {};
  }

  const seenCanon = new Set<string>();
  const items: ReceiptExtractedLine[] = [];
  for (const row of Array.isArray(parsed.items) ? parsed.items : []) {
    const rawName = String(row?.rawName ?? '').trim();
    if (!rawName) continue;
    const canon = canonicalizeFoodItem(rawName);
    if (seenCanon.has(canon.canonicalKey)) continue;
    seenCanon.add(canon.canonicalKey);
    items.push({
      rawName,
      normalizedName: canon.normalizedName,
      canonicalKey: canon.canonicalKey,
      quantityNote: String(row?.quantityNote ?? '').trim(),
    });
  }

  const outputPayload = {
    receiptLabel:
      (params.receiptLabel ?? '').trim() ||
      (parsed.receiptLabel ?? '').trim() ||
      'Grocery receipt',
    items,
    note:
      (parsed.note ?? '').trim() ||
      (items.length > 0
        ? 'Review these purchased items and confirm which ones you still have on hand.'
        : 'No grocery food items were readable from this receipt. Try a clearer photo or add items manually.'),
  };

  if (params.db) {
    setCachedImageExtraction(params.db, 'grocery_receipt', imageSha256, outputPayload);
    const um = response.usageMetadata;
    logLlmUsage(params.db, {
      workflowName: 'receipt_extract',
      profileId: params.profileId,
      model: GEMINI_MODEL,
      executionMode: 'live',
      inputTokens: um?.promptTokenCount ?? 0,
      outputTokens: um?.candidatesTokenCount ?? 0,
      thoughtTokens: um?.thoughtsTokenCount ?? 0,
      latencyMs: Date.now() - startedMs,
    });
  }

  return {
    ...outputPayload,
    imageSha256,
    cacheHit: false,
    executionMode: 'live',
  };
}
