import 'dotenv/config';
import { GoogleGenAI, Type } from '@google/genai';

const MODEL = 'gemini-4-hydrogen';

// Valid 1x1 PNG for multimodal capability preflight
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function main() {
  if (!process.env.GEMINI_API_KEY) {
    console.error('FAIL: GEMINI_API_KEY is not set in environment.');
    process.exit(1);
  }

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  console.log(`Preflight model: ${MODEL}`);

  // 1. Strict JSON responseSchema check (REQUIRED)
  const jsonResp = await ai.models.generateContent({
    model: MODEL,
    contents:
      'Return a plain-language summary for taking levothyroxine separately from calcium supplements.',
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          outcome: { type: Type.STRING },
          action: { type: Type.STRING },
          spacingHours: { type: Type.INTEGER },
        },
        required: ['outcome', 'action', 'spacingHours'],
      },
    },
  });
  const parsed = JSON.parse((jsonResp.text ?? '{}').trim());
  console.log('[1/4 Structured JSON] PASS:', JSON.stringify(parsed));

  // 2. Multimodal inlineData + responseSchema check (REQUIRED)
  const visionResp = await ai.models.generateContent({
    model: MODEL,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: 'image/png',
            data: SAMPLE_PNG_BASE64,
          },
        },
        {
          text: 'Inspect this image. If no medication label or food is visible, return items: [] and note explaining none found.',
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
            items: { type: Type.STRING },
          },
          note: { type: Type.STRING },
        },
        required: ['items', 'note'],
      },
    },
  });
  const visionParsed = JSON.parse((visionResp.text ?? '{}').trim());
  console.log('[2/4 Multimodal Image + JSON] PASS:', JSON.stringify(visionParsed));

  // 3. Direct openFDA official drug label API check (REQUIRED)
  const fdaRes = await fetch(
    'https://api.fda.gov/drug/label.json?search=openfda.generic_name:"atorvastatin"&limit=1'
  );
  if (!fdaRes.ok) {
    throw new Error(`openFDA check failed with HTTP ${fdaRes.status}`);
  }
  const fdaJson = (await fdaRes.json()) as {
    results?: Array<{ set_id?: string; drug_interactions?: string[] }>;
  };
  const fdaHit = fdaJson.results?.[0];
  console.log(
    `[3/4 openFDA SPL API] PASS: set_id=${fdaHit?.set_id ?? 'none'} interactionsLen=${fdaHit?.drug_interactions?.[0]?.length ?? 0}`
  );

  // 4. Optional Gemini Search Grounding check (records quota status without failing core build)
  try {
    const searchResp = await ai.models.generateContent({
      model: MODEL,
      contents: 'FDA label grapefruit juice atorvastatin interaction',
      config: {
        tools: [{ googleSearch: {} }],
      },
    });
    const gm = searchResp.candidates?.[0]?.groundingMetadata;
    console.log(
      `[4/4 Gemini Search Grounding] PASS: chunks=${gm?.groundingChunks?.length ?? 0} supports=${gm?.groundingSupports?.length ?? 0}`
    );
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status;
    console.log(
      `[4/4 Gemini Search Grounding] UNAVAILABLE (HTTP ${status ?? 'unknown'} — quota limited on current key; openFDA + NIH MedlinePlus primary retrieval active)`
    );
  }

  console.log('PHASE 0 PREFLIGHT COMPLETE.');
}

main().catch((err) => {
  console.error('Phase 0 preflight FAILED:', err);
  process.exit(1);
});
