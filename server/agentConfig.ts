import type { AiExecutionMode } from '../shared/types.ts';

export type ThinkingLevelSetting = 'minimal' | 'low' | 'medium' | 'high';

export interface AgentRuntimeConfig {
  maxInputChars: number;
  coordinatorMaxOutputTokens: number;
  checkerMaxOutputTokens: number;
  photoMaxOutputTokens: number;
  receiptMaxOutputTokens: number;
  mealIdeasMaxOutputTokens: number;
  thinkingLevel: ThinkingLevelSetting;
  maxToolRounds: number;
  maxRetries: number;
  runTimeoutMs: number;
  interactionCacheTtlMs: number;
  safetyFloorVersion: string;
  promptSchemaVersion: string;
  // Configurable token rate estimates (USD per 1M tokens) for cost visibility
  inputCostPerMillionUsd: number;
  outputCostPerMillionUsd: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number, min = 1): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  return parsed;
}

function parseNonNegativeFloat(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return parsed;
}

function parseThinkingLevel(raw: string | undefined): ThinkingLevelSetting {
  if (raw === 'minimal' || raw === 'low' || raw === 'medium' || raw === 'high') {
    return raw;
  }
  return 'low';
}

export function getAgentConfig(): AgentRuntimeConfig {
  return {
    maxInputChars: parsePositiveInt(process.env.AGENT_MAX_INPUT_CHARS, 12_000, 1_500),
    coordinatorMaxOutputTokens: parsePositiveInt(process.env.AGENT_MAX_OUTPUT_TOKENS, 700, 128),
    checkerMaxOutputTokens: parsePositiveInt(process.env.AGENT_CHECKER_MAX_OUTPUT_TOKENS, 900, 256),
    photoMaxOutputTokens: parsePositiveInt(process.env.AGENT_PHOTO_MAX_OUTPUT_TOKENS, 350, 128),
    receiptMaxOutputTokens: parsePositiveInt(process.env.AGENT_RECEIPT_MAX_OUTPUT_TOKENS, 450, 128),
    mealIdeasMaxOutputTokens: parsePositiveInt(
      process.env.AGENT_MEAL_IDEAS_MAX_OUTPUT_TOKENS,
      900,
      256
    ),
    thinkingLevel: parseThinkingLevel(process.env.AGENT_THINKING_LEVEL),
    maxToolRounds: parsePositiveInt(process.env.AGENT_MAX_TOOL_ROUNDS, 4, 1),
    maxRetries: parsePositiveInt(process.env.AGENT_MAX_RETRIES, 1, 0),
    runTimeoutMs: parsePositiveInt(process.env.AGENT_RUN_TIMEOUT_MS, 20_000, 2_000),
    interactionCacheTtlMs: 24 * 60 * 60 * 1000,
    safetyFloorVersion: '2026.12.v2',
    promptSchemaVersion: '2026.12.v2',
    inputCostPerMillionUsd: parseNonNegativeFloat(process.env.AGENT_INPUT_COST_PER_1M, 0.3),
    outputCostPerMillionUsd: parseNonNegativeFloat(process.env.AGENT_OUTPUT_COST_PER_1M, 1.2),
  };
}

let runtimeAiModeOverride: AiExecutionMode | null = null;

export function getAiExecutionMode(): AiExecutionMode {
  if (runtimeAiModeOverride) return runtimeAiModeOverride;
  const envVal = (process.env.MEDCLARITY_AI_MODE ?? '').trim().toLowerCase();
  return envVal === 'demo' ? 'demo' : 'live';
}

export function setAiExecutionMode(mode: AiExecutionMode): AiExecutionMode {
  runtimeAiModeOverride = mode;
  return mode;
}

export function resetAiExecutionMode(): void {
  runtimeAiModeOverride = null;
}

export function estimateCostUsd(params: {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens?: number;
  cachedTokens?: number;
}): number {
  const cfg = getAgentConfig();
  const billableInput = Math.max(0, params.inputTokens - (params.cachedTokens ?? 0));
  const cachedInput = Math.max(0, params.cachedTokens ?? 0);
  const totalOut = Math.max(0, params.outputTokens) + Math.max(0, params.thoughtTokens ?? 0);
  const inputCost = (billableInput / 1_000_000) * cfg.inputCostPerMillionUsd;
  const cachedCost = (cachedInput / 1_000_000) * (cfg.inputCostPerMillionUsd * 0.25);
  const outputCost = (totalOut / 1_000_000) * cfg.outputCostPerMillionUsd;
  return Number((inputCost + cachedCost + outputCost).toFixed(6));
}
