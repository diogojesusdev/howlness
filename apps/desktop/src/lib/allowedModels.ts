/**
 * The allowed-model editor's rules (Settings > Setup, the Agent backend card), kept out of the page so they can be tested: an empty list means every
 * model of the backend is allowed, and the ticks always say what they do. The engine enforces the list (`model-allow.ts`);
 * this is only what the editor stores.
 */

/** What the editor shows above the list: "All 240 allowed", or how many of the catalogue's models are ticked. */
export function allowedSummary(current: readonly string[], catalogue: readonly string[]): string {
  if (current.length === 0) return `All ${catalogue.length} allowed`;
  return `${current.length} of ${catalogue.length || current.length} allowed`;
}

/** Whether every model of the catalogue is ticked: the state that is stored as "all allowed" (an empty list). */
export function allowsEverything(current: readonly string[], catalogue: readonly string[]): boolean {
  return catalogue.length > 0 && catalogue.every((ref) => current.includes(ref));
}

/** One tick or untick: the list to store, and whether it was refused for leaving nothing allowed. */
export interface AllowedTick {
  next: string[];
  /**
   * Set when unticking would have emptied the list, which does not mean "nothing" but "every model allowed": the
   * opposite of the click. The editor keeps the last allowed model and says so; Allow all is the way to open it again.
   */
  refused: boolean;
}

/**
 * One tick or untick. An open backend (an empty list) shows everything ticked, so unticking one narrows the list to
 * everything else — the box then means what it shows. The result is stored as an empty list when the whole catalogue is
 * ticked again, so it keeps meaning "all, including what the catalogue adds later".
 */
export function tickAllowed(current: readonly string[], catalogue: readonly string[], reference: string): AllowedTick {
  const ticked = current.length === 0 || current.includes(reference);
  const next = current.length === 0
    ? catalogue.filter((ref) => ref !== reference)
    : ticked ? current.filter((ref) => ref !== reference) : [...current, reference];
  if (ticked && next.length === 0) return { next: [...current], refused: true };
  return { next: allowsEverything(next, catalogue) ? [] : next, refused: false };
}
