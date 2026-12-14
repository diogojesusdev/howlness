import { store } from './store.svelte';

/**
 * Where a file that is not in the workspace's own folder is looked for: the code repos of the session's change (the
 * OpenSpec `code-file` route). Null outside a workspace.
 */
export function codeFileUrl(scopeId: string | null | undefined, sessionId: string | null | undefined = store.sessionId): string | null {
  if (!scopeId) return null;
  // Only an OpenSpec workspace has change code repos; elsewhere the route only answers "not an OpenSpec root".
  if (!store.scope(scopeId)?.openspec) return null;
  const change = sessionId ? store.changeOfSession(sessionId) : null;
  const base = `/api/scopes/${encodeURIComponent(scopeId)}/openspec/code-file`;
  return change ? `${base}?change=${encodeURIComponent(change)}` : base;
}
