import type { AppState, Scope, SessionSummary } from '@howlness/protocol';

/**
 * Changes the user made that show before the engine has confirmed them (docs/UX.md, "Optimistic and immediate").
 *
 * An edit is put on the state at once, and put again on every state the engine wrote before it had the change, so a row
 * the user just moved never jumps back and forth. A state read that started after the engine said yes is the truth, also
 * where it differs (a title it shortened). When the engine refuses, the edit is undone.
 */
export interface Edit<S> {
  /** Puts the change on a state. It runs again on every newer state, so it must give the same result each time. */
  apply(state: S): void;
  /** Puts back what the change replaced. */
  undo(state: S): void;
}

export class PendingEdits<S> {
  /** `confirmed`: when the engine said yes, on the count `now()` gives; null while it has not. */
  #edits: Array<{ edit: Edit<S>; confirmed: number | null }> = [];
  #clock = 0;
  #lines = new Map<string, Promise<unknown>>();
  #state: () => S | null;

  constructor(state: () => S | null) {
    this.#state = state;
  }

  /** The moment a state read starts, for `reapply`. */
  now(): number {
    return this.#clock;
  }

  /**
   * Puts the edits on a state the engine sent that it may not have had yet: all of them, or for a read that started at
   * `since` the ones the engine had not confirmed by then.
   */
  reapply(state: S, since = -1): void {
    for (const { edit, confirmed } of this.#edits) if (confirmed === null || confirmed > since) edit.apply(state);
  }

  #drop(edit: Edit<S>): void {
    this.#edits = this.#edits.filter((other) => other.edit !== edit);
  }

  /**
   * Shows `edit` now and sends it. Edits of one `line` are sent one after the other, so two quick drags reach the engine
   * in the order they were made. `settled` brings the engine's own state; the edit holds until it is done. Rejects with
   * the engine's error once the edit is undone.
   */
  async run<T>(line: string, edit: Edit<S>, send: () => Promise<T>, settled?: () => Promise<unknown> | void): Promise<T> {
    const entry: { edit: Edit<S>; confirmed: number | null } = { edit, confirmed: null };
    this.#edits.push(entry);
    const now = this.#state();
    if (now) edit.apply(now);
    const before = this.#lines.get(line);
    const sent = before ? before.then(send, send) : send();
    this.#lines.set(line, sent);
    try {
      const result = await sent;
      entry.confirmed = this.#clock += 1;
      void Promise.resolve(settled?.()).catch(() => undefined).finally(() => this.#drop(edit));
      return result;
    } catch (error) {
      this.#drop(edit);
      const state = this.#state();
      if (state) {
        edit.undo(state);
        this.reapply(state);
      }
      throw error;
    } finally {
      if (this.#lines.get(line) === sent) this.#lines.delete(line);
    }
  }
}

type Sessions = Pick<AppState, 'sessions'>;
type Scopes = Pick<AppState, 'scopes'>;

/** Sets fields of one session: its title, when it was archived. */
export function sessionEdit(state: Sessions, id: string, fields: Partial<SessionSummary>): Edit<Sessions> {
  const find = (from: Sessions) => from.sessions.find((session) => session.id === id);
  const current = find(state);
  const before = Object.fromEntries(Object.keys(fields).map((key) => [key, current?.[key as keyof SessionSummary]])) as Partial<SessionSummary>;
  const set = (values: Partial<SessionSummary>) => (from: Sessions) => {
    const session = find(from);
    if (session) Object.assign(session, values);
  };
  return { apply: set(fields), undo: set(before) };
}

/** Takes one session out of the lists. */
export function removeSessionEdit(state: Sessions, id: string): Edit<Sessions> {
  const index = state.sessions.findIndex((session) => session.id === id);
  const session = state.sessions[index];
  return {
    apply: (from) => { if (from.sessions.some((item) => item.id === id)) from.sessions = from.sessions.filter((item) => item.id !== id); },
    undo: (from) => {
      if (!session || from.sessions.some((item) => item.id === id)) return;
      from.sessions = [...from.sessions.slice(0, index), session, ...from.sessions.slice(index)];
    },
  };
}

export function renameScopeEdit(state: Scopes, id: string, label: string): Edit<Scopes> {
  const before = state.scopes.find((scope) => scope.id === id)?.label;
  const set = (value: string | undefined) => (from: Scopes) => {
    const scope = from.scopes.find((item) => item.id === id);
    if (scope && value !== undefined) scope.label = value;
  };
  return { apply: set(label), undo: set(before) };
}

const sameOrder = (scopes: readonly Scope[], next: readonly Scope[]): boolean => scopes.length === next.length && scopes.every((scope, index) => scope.id === next[index]!.id);

/** Puts the named workspaces first, in this order, and keeps the others after them, as the engine does. */
export function orderScopesEdit(state: Scopes, ids: readonly string[]): Edit<Scopes> {
  const before = state.scopes.map((scope) => scope.id);
  const order = (wanted: readonly string[]) => (from: Scopes) => {
    const named = wanted.flatMap((id) => from.scopes.find((scope) => scope.id === id) ?? []);
    const next = [...named, ...from.scopes.filter((scope) => !wanted.includes(scope.id))];
    if (!sameOrder(from.scopes, next)) from.scopes = next;
  };
  return { apply: order(ids), undo: order(before) };
}

/** Sets which repos a multi-repo workspace holds, with the mark each of them carries. */
export function scopeMembersEdit(state: Scopes, groupId: string, members: readonly string[]): Edit<Scopes> {
  const before = state.scopes.find((scope) => scope.id === groupId)?.members ?? [];
  const set = (wanted: readonly string[]) => (from: Scopes) => {
    for (const scope of from.scopes) {
      if (scope.id === groupId) scope.members = [...wanted];
      else if (wanted.includes(scope.id)) scope.group = groupId;
      else if (scope.group === groupId) delete scope.group;
    }
  };
  return { apply: set(members), undo: set(before) };
}

export function removeScopeEdit(state: Scopes, id: string): Edit<Scopes> {
  const index = state.scopes.findIndex((scope) => scope.id === id);
  const scope = state.scopes[index];
  return {
    apply: (from) => { if (from.scopes.some((item) => item.id === id)) from.scopes = from.scopes.filter((item) => item.id !== id); },
    undo: (from) => {
      if (!scope || from.scopes.some((item) => item.id === id)) return;
      from.scopes = [...from.scopes.slice(0, index), scope, ...from.scopes.slice(index)];
    },
  };
}
