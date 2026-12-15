import { Type } from '@google/genai';
import crypto from 'crypto';
import type { PhotoExtractedItem } from '../shared/types.ts';
import { GEMINI_MODEL, getGeminiClient, withTransientRetry } from './gemini.ts';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']);

/**
 * Transiently extracts medicine labels, supplements, or foods/drinks from an uploaded photo
 * in memory using gemini-4-hydrogen. Photos are NEVER saved to disk or database.
 */
export async function extractItemsFromPhoto(params: {
  imageBase64: string;
  mimeType: string;
}): Promise<{ items: PhotoExtractedItem[]; note: string }> {
  const cleanMime = params.mimeType.toLowerCase().trim();
  if (!ALLOWED_IMAGE_MIMES.has(cleanMime)) {
    throw new Error('Please upload a JPG, PNG, or WebP photo.');
  }

  // Strip optional data URI prefix
  const base64Data = params.imageBase64.replace(/^data:[^;]+;base64,/, '').trim();
  if (!base64Data || base64Data.length > 10_000_000) {
    throw new Error('Photo is missing or larger than the 7 MB limit.');
  }

  const ai = getGeminiClient();

  const response = await withTransientRetry(() =>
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
            text: `Inspect this photo of a pill bottle, supplement label, food package, drink, or meal.
Extract every readable medicine, supplement, or food/drink item you see.
Use plain language. If text is blurry, cut off, or strength is unclear, set needsReview to true and explain briefly in reviewReason (under 15 words).
If no medicine, supplement, or food is clearly visible, return an empty items list and a short helpful note.`,
          },
        ],
      },
      config: {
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
    })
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

  return {
    items,
    note:
      typeof parsed?.note === 'string' && parsed.note.trim()
        ? parsed.note.trim()
        : items.length > 0
        ? 'Check each item below and fix anything that looks wrong before checking.'
        : 'We could not read any medicines or foods in this photo. Try a closer, well-lit picture or type the name instead.',
  };
}
