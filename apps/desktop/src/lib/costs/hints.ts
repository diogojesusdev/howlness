import type { CostHint } from '@howlness/protocol';
import { fmtContext } from '../format';
import { store } from '../store.svelte';

/** The button of a cost hint. Every hint is about something the user controls, and its button does it (ADR-0115). */
export const HINT_BUTTON: Record<CostHint['kind'], string> = {
  'lower-context': 'Lower context limit',
  'carry-over': 'New session',
  'smart-compact': 'Turn on Smart compact',
};

export async function takeHint(hint: CostHint, sessionId: string): Promise<void> {
  const session = store.session(sessionId);
  if (!session) return;
  if (hint.kind === 'carry-over') store.newSessionIn(session.scopeId);
  else if (hint.kind === 'smart-compact') await store.setSmartCompact(sessionId, true);
  else if (store.sessionId === sessionId) {
    if (hint.limit === 'default') await store.setPick('contextTier', 'default');
    else if (hint.limit) await store.setPick('contextLimit', hint.limit);
    store.toast('info', hint.limit === 'default' || !hint.limit ? 'This session now uses the default context size.' : `This session's context limit is now ${fmtContext(hint.limit)}.`);
  }
}
