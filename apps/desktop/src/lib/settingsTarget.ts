import type { BackendId } from '@howlness/protocol';

/**
 * The backend whose Settings picks are on screen: the one being picked in the Agentic Backend radio (pending, before
 * Apply) until it is applied, else the saved one. A Copilot-only install always shows Copilot.
 */
export function settingsTargetBackend(input: {
  saved: BackendId;
  pending: BackendId | null;
  copilotOnly: boolean;
}): BackendId {
  return input.copilotOnly ? 'copilot' : input.pending ?? input.saved;
}
