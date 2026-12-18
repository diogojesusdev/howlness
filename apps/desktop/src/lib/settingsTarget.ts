import type { BackendId } from '@howlness/protocol';

/**
 * The backend whose Settings picks are on screen: the saved one (clicking another in the Agentic Backend radio saves
 * it at once). A Copilot-only install always shows Copilot.
 */
export function settingsTargetBackend(input: { saved: BackendId; copilotOnly: boolean }): BackendId {
  return input.copilotOnly ? 'copilot' : input.saved;
}
