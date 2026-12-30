import { modelThinking, type ModelInfo } from '@howlness/protocol';

export const GENERIC_EFFORTS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const ORDER = ['off', 'minimal', 'low', 'medium', 'standard', 'high', 'xhigh', 'max'];

export function effortLevels(models: ModelInfo[], reference: string | null | undefined, fallback = GENERIC_EFFORTS): string[] {
  const model = models.find((item) => `${item.provider}/${item.id}` === reference);
  return model?.thinkingLevels?.length ? model.thinkingLevels : fallback;
}

export function effortValue(models: ModelInfo[], reference: string | null | undefined, value: string, fallback = GENERIC_EFFORTS): string {
  const model = models.find((item) => `${item.provider}/${item.id}` === reference);
  if (!model?.thinkingLevels?.length) return value === 'standard' && fallback.includes('medium') ? 'medium' : value;
  const mapped = modelThinking(reference, value);
  const levels = effortLevels(models, reference, fallback);
  if (levels.includes(mapped)) return mapped;
  for (let index = ORDER.indexOf(mapped); index >= 0; index -= 1) {
    if (levels.includes(ORDER[index]!)) return ORDER[index]!;
  }
  return levels[0]!;
}

export function effortOptions(models: ModelInfo[], reference: string | null | undefined, fallback = GENERIC_EFFORTS) {
  return effortLevels(models, reference, fallback).map((value) => ({ value, label: value }));
}
