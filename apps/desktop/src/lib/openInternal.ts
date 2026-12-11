import type { RepoArtifact } from '@howlness/protocol';
import { api } from './api';
import { progressView } from './openspec/progress.svelte';
import type { InternalTarget } from './internalLinks';
import { store } from './store.svelte';

/** Takes the user to a file, session, artifact or OpenSpec change a message pointed at. */
export function openInternal(target: InternalTarget): void {
  store.tab = 'workspace';
  if (target.kind === 'file') {
    void openFile(target);
    return;
  }
  if (target.kind === 'artifact') {
    void store.openArtifact(target.id);
    return;
  }
  if (target.kind === 'session') {
    if (!store.session(target.id)) {
      store.toast('error', 'That session no longer exists.');
      return;
    }
    store.scopeView = 'sessions';
    void store.selectSession(target.id);
    return;
  }
  if (!store.scopeId) return;
  progressView.choose(store.scopeId, target.id);
  store.scopeView = 'sessions';
}

/**
 * A file link opens the Files tab. A session can also link a file it wrote outside the repo (a Copilot session's
 * `files/icon-options.png`); that one is kept as an artifact of the repo and opened there instead of failing.
 */
async function openFile(target: Extract<InternalTarget, { kind: 'file' }>): Promise<void> {
  const scopeId = store.scopeId;
  const sessionId = store.sessionId;
  if (scopeId && sessionId) {
    const inRepo = await api.get(`/api/scopes/${scopeId}/file?path=${encodeURIComponent(target.path)}`).then(() => true, () => false);
    if (!inRepo) {
      try {
        const { artifact } = await api.post<{ artifact: RepoArtifact }>(`/api/sessions/${sessionId}/artifacts/recover`, { path: target.path });
        await store.loadArtifacts(scopeId, true);
        await store.openArtifact(artifact.id);
      } catch {
        store.toast('error', `${target.path} is missing: it is not in the repo, and the session did not keep it as an artifact.`);
      }
      return;
    }
  }
  store.pendingFile = { path: target.path, from: target.from, to: target.to };
  store.scopeView = 'artifacts';
}
