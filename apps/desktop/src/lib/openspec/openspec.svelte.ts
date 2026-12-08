import type {
  ChangeDetail,
  EngineEvent,
  OpenSpecDoctorReport,
  OpenSpecOverview,
  OpenSpecSaveResult,
  SpecDetail,
  ValidationReport,
} from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';

/** What the right side of the OpenSpec tab shows. */
export type OpenSpecView = { kind: 'change'; id: string } | { kind: 'spec'; id: string } | { kind: 'validate' } | null;

export const INSTALL_COMMAND = 'npm install -g @fission-ai/openspec@latest';

const base = (scopeId: string) => `/api/scopes/${encodeURIComponent(scopeId)}/openspec`;
const viewKey = (scopeId: string) => `howlness.openspec.${scopeId}`;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function readView(scopeId: string): OpenSpecView {
  try {
    const value = JSON.parse(localStorage.getItem(viewKey(scopeId)) ?? 'null') as OpenSpecView;
    if (value && (value.kind === 'validate' || ((value.kind === 'change' || value.kind === 'spec') && typeof value.id === 'string'))) return value;
  } catch {
    // a broken entry just means no selection
  }
  return null;
}

/**
 * Client state of the OpenSpec tab for the active scope: the change list, the
 * open change (or spec, or validation), kept fresh by `openspec.changed`
 * events. The selection is remembered per scope.
 */
class OpenSpecClient {
  scopeId = $state<string | null>(null);
  overview = $state<OpenSpecOverview | null>(null);
  loading = $state(false);
  error = $state<string | null>(null);
  view = $state<OpenSpecView>(null);
  detail = $state<ChangeDetail | null>(null);
  spec = $state<SpecDetail | null>(null);
  detailLoading = $state(false);
  detailError = $state<string | null>(null);
  validation = $state<ValidationReport | null>(null);
  validating = $state(false);
  doctor = $state<OpenSpecDoctorReport | null>(null);
  doctoring = $state(false);
  /** Bumped on every refresh so views that fetch on their own (the delta) reload too. */
  revision = $state(0);

  #unsubscribe: (() => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;

  /** Start showing a scope; returns the detach function for the component's effect. */
  attach(scopeId: string): () => void {
    if (!this.#unsubscribe) this.#unsubscribe = store.onEvent((event) => this.#onEvent(event));
    if (this.scopeId !== scopeId) {
      this.scopeId = scopeId;
      this.overview = null;
      this.detail = null;
      this.spec = null;
      this.validation = null;
      this.doctor = null;
      this.view = readView(scopeId);
    }
    void this.load();
    if (this.view) void this.loadView();
    return () => {
      if (this.#timer) clearTimeout(this.#timer);
      this.#timer = null;
    };
  }

  async load(): Promise<void> {
    const scopeId = this.scopeId;
    if (!scopeId) return;
    this.loading = !this.overview;
    try {
      const overview = await api.get<OpenSpecOverview>(base(scopeId));
      if (scopeId !== this.scopeId) return;
      this.overview = overview;
      this.error = null;
      if (!this.view) {
        const first = overview.changes[0];
        if (first) await this.open({ kind: 'change', id: first.id });
      }
    } catch (error) {
      if (scopeId === this.scopeId) this.error = message(error);
    } finally {
      if (scopeId === this.scopeId) this.loading = false;
    }
  }

  async open(view: OpenSpecView): Promise<void> {
    if (!this.scopeId) return;
    this.view = view;
    localStorage.setItem(viewKey(this.scopeId), JSON.stringify(view));
    if (view?.kind !== 'change') this.detail = null;
    if (view?.kind !== 'spec') this.spec = null;
    await this.loadView();
  }

  async loadView(): Promise<void> {
    const scopeId = this.scopeId;
    const view = this.view;
    if (!scopeId || !view) return;
    if (view.kind === 'validate') {
      if (!this.validation && !this.validating) await this.validate(null);
      return;
    }
    const same = (view.kind === 'change' && this.detail?.id === view.id) || (view.kind === 'spec' && this.spec?.id === view.id);
    this.detailLoading = !same;
    try {
      if (view.kind === 'change') {
        const detail = await api.get<ChangeDetail>(`${base(scopeId)}/changes/${encodeURIComponent(view.id)}`);
        if (this.view === view) this.detail = detail;
      } else {
        const spec = await api.get<SpecDetail>(`${base(scopeId)}/specs/${encodeURIComponent(view.id)}`);
        if (this.view === view) this.spec = spec;
      }
      if (this.view === view) this.detailError = null;
    } catch (error) {
      if (this.view !== view) return;
      this.detailError = message(error);
      if (view.kind === 'change') this.detail = null;
      else this.spec = null;
    } finally {
      if (this.view === view) this.detailLoading = false;
    }
  }

  async refresh(): Promise<void> {
    this.revision += 1;
    await Promise.all([this.load(), this.view?.kind === 'validate' ? Promise.resolve() : this.loadView()]);
  }

  async validate(change: string | null): Promise<void> {
    const scopeId = this.scopeId;
    if (!scopeId) return;
    this.validating = true;
    try {
      const report = await api.post<ValidationReport>(`${base(scopeId)}/validate`, change ? { change } : {});
      if (scopeId === this.scopeId) this.validation = report;
    } catch (error) {
      if (scopeId === this.scopeId) store.toast('error', message(error));
    } finally {
      this.validating = false;
    }
  }

  async runDoctor(): Promise<void> {
    const scopeId = this.scopeId;
    if (!scopeId) return;
    this.doctoring = true;
    try {
      const report = await api.post<OpenSpecDoctorReport>(`${base(scopeId)}/doctor`, {});
      if (scopeId === this.scopeId) this.doctor = report;
    } catch (error) {
      store.toast('error', message(error));
    } finally {
      this.doctoring = false;
    }
  }

  /** Saves an artifact; throws with the engine's message (a 409 says the file changed on disk). */
  async save(path: string, text: string, etag: string, force = false): Promise<OpenSpecSaveResult> {
    if (!this.scopeId) throw new Error('No scope');
    const saved = await api.put<OpenSpecSaveResult>(`${base(this.scopeId)}/file`, { path, text, etag, force });
    await this.refresh();
    return saved;
  }

  #onEvent(event: EngineEvent): void {
    if (event.type !== 'openspec.changed' || event.scopeId !== this.scopeId) return;
    // Several events in a row (an agent writing files) become one refresh.
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      if (!event.openspec) {
        this.overview = null;
        return;
      }
      void this.refresh();
    }, 200);
  }
}

export const openspec = new OpenSpecClient();
