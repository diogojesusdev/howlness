/** Apply a session-local cap without changing the shared model catalog. */
export function withContextLimit(model: unknown, limit: number | null | undefined): unknown {
  if (limit == null) return model;
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error('Context size must be a positive whole number of tokens.');
  if (!model || typeof model !== 'object' || !('contextWindow' in model)
    || typeof model.contextWindow !== 'number' || model.contextWindow <= 0) {
    throw new Error('This model does not advertise a context window.');
  }
  if (limit > model.contextWindow) throw new Error(`Context size exceeds this model's ${model.contextWindow} token maximum.`);
  return {
    ...model,
    contextWindow: limit,
    ...('maxTokens' in model && typeof model.maxTokens === 'number'
      ? { maxTokens: Math.min(model.maxTokens, limit) }
      : {}),
  };
}
