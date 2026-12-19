import type { AppRelease } from '@howlness/protocol';
import { api } from './api';
import { shownVersion } from './appRelease';
import { store } from './store.svelte';

/**
 * The app's version and its release notes. A published payload knows its own version from the engine; a source checkout
 * only has the placeholder version from its own package.json, so it shows the latest published release's version
 * instead. Opening the dialog reads the notes of the version shown (the latest release on a checkout, the engine's
 * version on a payload).
 */
export class ReleasesStore {
  open = $state(false);
  release = $state<AppRelease | null>(null);
  loading = $state(false);
  error = $state<string | null>(null);
  /** The latest published release, read once on a source checkout for the version the top bar shows. */
  latest = $state<AppRelease | null>(null);
  latestState = $state<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  latestError = $state<string | null>(null);
  #latestRequest: Promise<void> | null = null;
  #token = 0;

  /** The version the app shows: a payload's own, or the latest published release on a source checkout. */
  get version(): string {
    return shownVersion(store.app, this.latest, this.latestState === 'failed');
  }

  /** Resolves the latest published release for a source checkout's version; a no-op on a payload. */
  ensureLatest(retry = false): Promise<void> {
    if (!store.app?.devBuild || this.latest) return Promise.resolve();
    if (this.#latestRequest) return this.#latestRequest;
    if (!retry && this.latestState !== 'idle') return Promise.resolve();
    this.latestState = 'loading';
    this.latestError = null;
    this.#latestRequest = api.get<AppRelease>('/api/releases/latest')
      .then((release) => { this.latest = release; this.latestState = 'ready'; })
      .catch((failure) => {
        this.latestState = 'failed';
        this.latestError = failure instanceof Error ? failure.message : String(failure);
      })
      .finally(() => { this.#latestRequest = null; });
    return this.#latestRequest;
  }

  /** Opens the release-notes dialog and loads the notes of the version shown. */
  async openNotes(): Promise<void> {
    if (this.loading) return;
    const token = ++this.#token;
    this.open = true;
    this.release = null;
    this.error = null;
    this.loading = true;
    try {
      if (store.app?.devBuild) {
        await this.ensureLatest(true);
        if (token !== this.#token) return;
        if (!this.latest) throw new Error(this.latestError ?? 'Could not read the latest release from GitHub.');
        this.release = this.latest;
        return;
      }
      const version = store.app?.version ?? '';
      if (!version) throw new Error('This build has no version to look up.');
      const release = await api.get<AppRelease>(`/api/releases/notes?version=${encodeURIComponent(version)}`);
      if (token === this.#token) this.release = release;
    } catch (failure) {
      if (token === this.#token) this.error = failure instanceof Error ? failure.message : String(failure);
    } finally {
      if (token === this.#token) this.loading = false;
    }
  }

  /** Closes the dialog and drops an answer still on its way. */
  close(): void {
    this.#token += 1;
    this.open = false;
    this.loading = false;
    this.release = null;
    this.error = null;
  }
}

export const releases = new ReleasesStore();
