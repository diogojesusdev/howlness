import type { JiraRefInfo, PrRefInfo, TaskRefInfo } from '@howlness/protocol';
import { api } from './api';
import type { InternalTarget } from './internalLinks';
import type { PrCheck } from './prChecks';

export type Lookup<T> = { status: 'loading' } | { status: 'ok'; data: T; at: number } | { status: 'error'; message: string; at: number };

const FRESH_MS = 60_000;
/** CI changes by the minute: a re-run that passes must not keep showing as failing for long. */
const CHECKS_FRESH_MS = 20_000;

type PrTarget = Extract<InternalTarget, { kind: 'pr' }>;

/**
 * What hover cards and chip clicks need to know about a reference: a pull request's title and state, a task's text.
 * Looked up when first hovered, shared by every chip that names the same thing, and asked again after a minute.
 */
class RefLookups {
  private prs = $state<Record<string, Lookup<PrRefInfo>>>({});
  private tasks = $state<Record<string, Lookup<TaskRefInfo>>>({});
  private issues = $state<Record<string, Lookup<JiraRefInfo>>>({});
  private checks = $state<Record<string, Lookup<PrCheck[]>>>({});
  private inflight = new Map<string, Promise<unknown>>();

  private once<T>(key: string, run: () => Promise<T>): Promise<T> {
    const running = this.inflight.get(key) as Promise<T> | undefined;
    if (running) return running;
    const next = run().finally(() => this.inflight.delete(key));
    this.inflight.set(key, next);
    return next;
  }

  prKey(target: PrTarget): string {
    return `${target.host ?? ''}/${target.repo}#${target.number}`.toLowerCase();
  }

  taskKey(change: string, id: string): string {
    return `${change}/${id}`;
  }

  pr(target: PrTarget): Lookup<PrRefInfo> | undefined {
    return this.prs[this.prKey(target)];
  }

  task(change: string, id: string): Lookup<TaskRefInfo> | undefined {
    return this.tasks[this.taskKey(change, id)];
  }

  loadPr(scopeId: string, target: PrTarget): Promise<PrRefInfo | null> {
    return this.once(`pr:${this.prKey(target)}`, () => this.fetchPr(scopeId, target));
  }

  prChecks(target: PrTarget): Lookup<PrCheck[]> | undefined {
    return this.checks[this.prKey(target)];
  }

  /** Every check of a pull request with its link, asked when a "N failing" is hovered; kept for a short while like CI. */
  loadPrChecks(scopeId: string, target: PrTarget): Promise<PrCheck[] | null> {
    return this.once(`checks:${this.prKey(target)}`, async () => {
      const key = this.prKey(target);
      const current = this.checks[key];
      if (current?.status === 'ok' && Date.now() - current.at < CHECKS_FRESH_MS) return current.data;
      if (!current || current.status === 'error') this.checks[key] = { status: 'loading' };
      const params = new URLSearchParams({ repo: target.repo, number: String(target.number) });
      if (target.host) params.set('host', target.host);
      try {
        const { checks } = await api.get<{ checks: PrCheck[] }>(`/api/scopes/${encodeURIComponent(scopeId)}/refs/pr/checks?${params}`);
        this.checks[key] = { status: 'ok', data: checks, at: Date.now() };
        return checks;
      } catch (error) {
        this.checks[key] = { status: 'error', message: error instanceof Error ? error.message : String(error), at: Date.now() };
        return null;
      }
    });
  }

  loadJira(key: string): Promise<JiraRefInfo | null> {
    return this.once(`jira:${key}`, () => this.fetchJira(key));
  }

  jira(key: string): Lookup<JiraRefInfo> | undefined {
    return this.issues[key];
  }

  private async fetchJira(key: string): Promise<JiraRefInfo | null> {
    const current = this.issues[key];
    if (current?.status === 'ok' && Date.now() - current.at < FRESH_MS) return current.data;
    if (current?.status === 'error' && Date.now() - current.at < FRESH_MS) return null;
    if (!current) this.issues[key] = { status: 'loading' };
    try {
      const data = await api.get<JiraRefInfo>(`/api/refs/jira?key=${encodeURIComponent(key)}`);
      this.issues[key] = { status: 'ok', data, at: Date.now() };
      return data;
    } catch (error) {
      this.issues[key] = { status: 'error', message: error instanceof Error ? error.message : String(error), at: Date.now() };
      return null;
    }
  }

  loadTask(scopeId: string, change: string, id: string): Promise<TaskRefInfo | null> {
    return this.once(`task:${this.taskKey(change, id)}`, () => this.fetchTask(scopeId, change, id));
  }

  private async fetchPr(scopeId: string, target: PrTarget): Promise<PrRefInfo | null> {
    const key = this.prKey(target);
    const current = this.prs[key];
    if (current?.status === 'ok' && Date.now() - current.at < FRESH_MS) return current.data;
    if (!current) this.prs[key] = { status: 'loading' };
    const params = new URLSearchParams({ repo: target.repo, number: String(target.number) });
    if (target.host) params.set('host', target.host);
    try {
      const data = await api.get<PrRefInfo>(`/api/scopes/${encodeURIComponent(scopeId)}/refs/pr?${params}`);
      this.prs[key] = { status: 'ok', data, at: Date.now() };
      return data;
    } catch (error) {
      this.prs[key] = { status: 'error', message: error instanceof Error ? error.message : String(error), at: Date.now() };
      return null;
    }
  }

  private async fetchTask(scopeId: string, change: string, id: string): Promise<TaskRefInfo | null> {
    const key = this.taskKey(change, id);
    const current = this.tasks[key];
    if (current?.status === 'ok' && Date.now() - current.at < FRESH_MS) return current.data;
    if (!current) this.tasks[key] = { status: 'loading' };
    try {
      const data = await api.get<TaskRefInfo>(`/api/scopes/${encodeURIComponent(scopeId)}/openspec/changes/${encodeURIComponent(change)}/tasks/${encodeURIComponent(id)}`);
      this.tasks[key] = { status: 'ok', data, at: Date.now() };
      return data;
    } catch (error) {
      this.tasks[key] = { status: 'error', message: error instanceof Error ? error.message : String(error), at: Date.now() };
      return null;
    }
  }
}

export const refs = new RefLookups();
