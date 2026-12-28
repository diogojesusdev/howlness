import type { RepoArtifact } from '@howlness/protocol';
import { api } from './api';
import { codeFileUrl } from './codeFiles';
import { jiraUrl, prUrl } from './chips';
import { refs } from './refs.svelte';
import { openExternal } from './shell';
import { progressView } from './openspec/progress.svelte';
import { isOutsideFilePath, type InternalTarget } from './internalLinks';
import { store } from './store.svelte';

/** Takes the user to a file, session, artifact or OpenSpec change a message pointed at. */
export function openInternal(target: InternalTarget): void {
  store.tab = 'workspace';
  if (target.kind === 'pr' || target.kind === 'jira' || target.kind === 'task') {
    void openReference(target);
    return;
  }
  if (target.kind === 'settings') {
    store.openSettings(target.level, target.section, target.name);
    return;
  }
  if (target.kind === 'file') {
    void openFile(target);
    return;
  }
  if (target.kind === 'artifact') {
    void store.openArtifact(target.id);
    return;
  }
  if (target.kind === 'session') {
    const session = store.session(target.id);
    if (!session) {
      store.toast('error', 'That session no longer exists.');
      return;
    }
    store.scopeView = 'sessions';
    void store.openSessionFromCard(session.scopeId, session.id);
    return;
  }
  if (!store.scopeId) return;
  progressView.choose(store.scopeId, target.id);
  store.scopeView = 'sessions';
}

/** A pull request and a Jira issue open on the web; a task opens its line of tasks.md in the Files tab. */
async function openReference(target: Extract<InternalTarget, { kind: 'pr' | 'jira' | 'task' }>): Promise<void> {
  const scopeId = store.scopeId;
  if (target.kind === 'jira') {
    const url = jiraUrl(target.key, { jiraBase: store.app?.settings.jiraBaseUrl ?? null });
    if (url) await openExternal(url);
    else store.toast('error', `Set your Jira address in Settings to open ${target.key}.`);
    return;
  }
  if (target.kind === 'pr') {
    let url = prUrl(target);
    if (!url && scopeId) url = (await refs.loadPr(scopeId, target))?.url ?? null;
    if (url) await openExternal(url);
    else store.toast('error', `Could not find ${target.repo}#${target.number}.`);
    return;
  }
  const change = target.change ?? store.changeOfSession(store.sessionId);
  if (!scopeId || !change) {
    store.toast('error', `Task ${target.id} needs an OpenSpec change to look in.`);
    return;
  }
  const info = await refs.loadTask(scopeId, change, target.id);
  if (info?.filePath) {
    store.pendingFile = { path: info.filePath, from: info.line, to: null };
    store.scopeView = 'artifacts';
    return;
  }
  progressView.choose(scopeId, change);
  store.scopeView = 'sessions';
}

/**
 * Shows a file in the Files tab. "No workspace" has no Files tab, so there the file opens in VS Code instead of the
 * click doing nothing.
 */
async function showFile(scopeId: string | null, path: string, from: number | null, to: number | null): Promise<void> {
  const scope = scopeId ? store.scope(scopeId) : null;
  if (scope?.internal && scope.path) {
    const absolute = /^(?:[a-zA-Z]:[\\/]|[\\/])/.test(path) ? path : `${scope.path.replace(/[\\/]+$/, '')}/${path}`;
    await api.post(`/api/scopes/${scope.id}/open`, { target: 'vscode', path: absolute, ...(from ? { line: from } : {}) });
    return;
  }
  store.pendingFile = { path, from, to };
  store.scopeView = 'artifacts';
}

/**
 * A file link opens the Files tab. A session can also link a file it wrote outside the repo (a Copilot session's
 * `files/icon-options.png`); that one is kept as an artifact of the repo and opened there instead of failing.
 */
async function openFile(target: Extract<InternalTarget, { kind: 'file' }>): Promise<void> {
  const scopeId = store.scopeId;
  const sessionId = store.sessionId;
  if (scopeId && isOutsideFilePath(target.path)) {
    try {
      const file = await api.get<{ path: string; absolutePath: string; scopeId: string | null; unavailable: boolean }>(`/api/scopes/${scopeId}/referenced-file?path=${encodeURIComponent(target.path)}`);
      if (file.scopeId) {
        if (scopeId !== file.scopeId) await store.selectScope(file.scopeId);
        await showFile(file.scopeId, file.path, target.from, target.to);
      } else {
        await api.post(`/api/scopes/${scopeId}/open`, { target: 'vscode', path: file.absolutePath, ...(target.from ? { line: target.from } : {}) });
      }
    } catch (error) {
      store.toast('error', error instanceof Error ? error.message : String(error));
    }
    return;
  }
  if (scopeId && sessionId) {
    const inRepo = await api.get(`/api/scopes/${scopeId}/file?path=${encodeURIComponent(target.path)}`).then(() => true, () => false);
    if (!inRepo) {
      // A store session cites files of the code repos its change works on: open them in that repo's own Files tab.
      const url = codeFileUrl(scopeId, sessionId);
      const code = url ? await api.get<{ path: string; scopeId: string | null }>(`${url}${url.includes('?') ? '&' : '?'}path=${encodeURIComponent(target.path)}`).catch(() => null) : null;
      if (code?.scopeId) {
        if (store.scopeId !== code.scopeId) await store.selectScope(code.scopeId);
        store.pendingFile = { path: code.path, from: target.from, to: target.to };
        store.scopeView = 'artifacts';
        return;
      }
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
  await showFile(scopeId, target.path, target.from, target.to);
}
