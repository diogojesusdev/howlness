import type { ContextTier } from '@howlness/protocol';
import { contextTiers, fmtContext } from '../format';

/** A stage's context choice as one select value: '' = none, a tier on Copilot, 'max' or a token count on PI. */
export function contextSelectValue(choice: { contextTier?: ContextTier | null; contextLimit?: number | null }, copilot: boolean): string {
  if (copilot) return choice.contextTier ?? '';
  return choice.contextLimit === null ? 'max' : choice.contextLimit !== undefined ? String(choice.contextLimit) : '';
}

export function contextSelectName(value: string): string {
  return value === 'default' ? 'Default' : value === 'long_context' ? 'Long' : value === 'max' ? 'Model max' : fmtContext(Number(value));
}

const LADDER = [32_000, 64_000, 128_000, 200_000, 256_000, 512_000];

/** What can be chosen: Copilot's two tiers, or on PI the model's maximum and the caps below its window. */
export function contextSelectValues(copilot: boolean, contextWindow: number | null | undefined): string[] {
  return copilot ? ['default', 'long_context'] : ['max', ...(contextWindow ? contextTiers(contextWindow) : LADDER).map(String)];
}

/** The fields a select value sets; the other backend's kind is left out. */
export function contextSelectFields(value: string, copilot: boolean): { contextTier?: ContextTier; contextLimit?: number | null } {
  if (!value) return {};
  if (copilot) return { contextTier: value as ContextTier };
  return { contextLimit: value === 'max' ? null : Number(value) };
}
