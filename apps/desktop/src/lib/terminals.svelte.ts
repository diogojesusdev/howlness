import type { TerminalInfo, TerminalProfiles } from '@howlness/protocol';
import { api } from './api';
// Type-only: xterm.js lives in terminalView.svelte.ts, which only the (lazily loaded) Terminal tab imports, so the
// page's first load neither fetches nor compiles it.
import type { TerminalView } from './terminalView.svelte';

/**
 * The Terminal tab's state. The shells run in the engine; here each one has an xterm.js view and a WebSocket. Views
 * are kept for the life of the page, not of the tab, so leaving the tab and coming back finds the screen, the
 * scroll position and the selection as they were, with no output missed while it was away.
 */

/** Every terminal the page knows, by scope, and the views that draw them. */
class TerminalsState {
  profiles = $state<TerminalProfiles | null>(null);
  /** Terminals by scope id, in the order they were opened. */
  byScope = $state<Record<string, TerminalInfo[]>>({});
  /** The terminal showing in each scope's tab. */
  active = $state<Record<string, string>>({});
  views = new Map<string, TerminalView>();

  list(scopeId: string): TerminalInfo[] {
    return this.byScope[scopeId] ?? [];
  }

  /** The view of a terminal, made on first use. The Terminal tab passes the class in, so xterm.js loads with it. */
  view(info: TerminalInfo, View: typeof TerminalView): TerminalView {
    let view = this.views.get(info.id);
    if (!view) {
      view = new View(info, {
        gone: (id) => this.#forget(info.scopeId, id),
        restart: (id) => void this.restart(info.scopeId, id).catch(() => undefined),
      });
      this.views.set(info.id, view);
    }
    return view;
  }

  async loadProfiles(): Promise<TerminalProfiles> {
    this.profiles ??= await api.get<TerminalProfiles>('/api/terminals/profiles');
    return this.profiles;
  }

  async load(scopeId: string): Promise<void> {
    const list = await api.get<TerminalInfo[]>(`/api/scopes/${encodeURIComponent(scopeId)}/terminals`);
    const ids = new Set(list.map((item) => item.id));
    for (const item of this.list(scopeId)) if (!ids.has(item.id)) this.#drop(item.id);
    this.byScope[scopeId] = list;
    const current = this.active[scopeId];
    if (!current || !ids.has(current)) this.active[scopeId] = list.at(-1)?.id ?? '';
  }

  async create(scopeId: string, profile?: string, size?: { cols: number; rows: number }): Promise<TerminalInfo> {
    const info = await api.post<TerminalInfo>(`/api/scopes/${encodeURIComponent(scopeId)}/terminals`, { profile, ...size });
    this.byScope[scopeId] = [...this.list(scopeId), info];
    this.active[scopeId] = info.id;
    return info;
  }

  async rename(scopeId: string, id: string, title: string): Promise<void> {
    const info = await api.put<TerminalInfo>(`/api/terminals/${encodeURIComponent(id)}`, { title });
    this.#replace(scopeId, info);
  }

  async restart(scopeId: string, id: string): Promise<void> {
    const info = await api.post<TerminalInfo>(`/api/terminals/${encodeURIComponent(id)}/restart`);
    this.#replace(scopeId, info);
  }

  async close(scopeId: string, id: string): Promise<void> {
    try {
      await api.del(`/api/terminals/${encodeURIComponent(id)}`);
    } catch (error) {
      // Already gone in the engine: still take it off the list.
      if (!/not found/i.test(error instanceof Error ? error.message : String(error))) throw error;
    }
    this.#forget(scopeId, id);
  }

  #replace(scopeId: string, info: TerminalInfo): void {
    this.byScope[scopeId] = this.list(scopeId).map((item) => (item.id === info.id ? info : item));
  }

  #forget(scopeId: string, id: string): void {
    const list = this.list(scopeId);
    const index = list.findIndex((item) => item.id === id);
    if (index < 0 && !this.views.has(id)) return;
    const next = list.filter((item) => item.id !== id);
    this.byScope[scopeId] = next;
    if (this.active[scopeId] === id) this.active[scopeId] = (next[index] ?? next[index - 1] ?? next.at(-1))?.id ?? '';
    this.#drop(id);
  }

  #drop(id: string): void {
    const view = this.views.get(id);
    this.views.delete(id);
    view?.dispose();
  }
}

export const terminals = new TerminalsState();
