import type { BackendId, OpenSpecGlobalStageSettings, OpenSpecStageChoice } from '@howlness/protocol';
import { store } from '../store.svelte';
import { fetchGlobalStageSettings, saveGlobalStageSettings } from './openspec.svelte';

/**
 * The global persona, model, effort and context of each OpenSpec stage, for the backend Settings shows. Settings →
 * OpenSpec edits them in two places (the table of every stage, and an open stage of Stages Configuration), so both read
 * and save through this one copy and a pick made in one shows in the other at once.
 */
class StageChoices {
  data = $state<OpenSpecGlobalStageSettings | null>(null);
  /** The stage whose save is running. */
  busy = $state<string | null>(null);
  error = $state<string | null>(null);
  #backend: BackendId | null = null;

  /** Reads the choices of a backend. The ones on screen stay until the answer when it is the same backend. */
  async load(backend: BackendId): Promise<void> {
    if (backend !== this.#backend) this.data = null;
    this.#backend = backend;
    this.error = null;
    try {
      const next = await fetchGlobalStageSettings(backend);
      if (backend === this.#backend) this.data = next;
    } catch (failure) {
      if (backend === this.#backend) this.error = failure instanceof Error ? failure.message : String(failure);
    }
  }

  /** Reads them again after the list of stages changed (a custom stage added, an optional one switched). */
  async reload(): Promise<void> {
    if (this.#backend) await this.load(this.#backend);
  }

  async save(stage: string, choice: OpenSpecStageChoice | null): Promise<void> {
    const backend = this.#backend;
    if (!backend) return;
    this.busy = stage;
    try {
      const next = await saveGlobalStageSettings({ [stage]: choice }, backend);
      if (backend === this.#backend) this.data = next;
    } catch (failure) {
      store.toast('error', failure instanceof Error ? failure.message : String(failure));
    } finally {
      this.busy = null;
    }
  }
}

export const stageChoices = new StageChoices();
