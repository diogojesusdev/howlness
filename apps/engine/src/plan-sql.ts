import type { TodoStatus } from '@howlness/protocol';

/**
 * Copilot CLI keeps its own todo list in a `todos` table that its `sql` tool writes. A model that reaches for it instead
 * of set_goal / todo_write would leave the session header empty, so the engine reads the simple statements it makes and
 * mirrors them into the visible plan. Pure and forgiving: anything it does not recognise is ignored, never an error.
 */

export interface SqlTodo {
  content: string;
  status: TodoStatus;
}

/** The todos after a batch of statements, in insertion order, keyed by the CLI's own row id. */
export type SqlTodoRows = Map<string, SqlTodo>;

const STATUS: Record<string, TodoStatus> = {
  pending: 'pending',
  in_progress: 'in_progress',
  done: 'completed',
  completed: 'completed',
  blocked: 'pending',
};

type Value = string | number | null;

/** Statements split on `;` outside quotes. */
function statements(query: string): string[] {
  const out: string[] = [];
  let current = '';
  let quote = false;
  for (let at = 0; at < query.length; at++) {
    const char = query[at]!;
    if (char === '\'') quote = !quote;
    if (char === ';' && !quote) {
      out.push(current.trim());
      current = '';
    } else current += char;
  }
  out.push(current.trim());
  return out.filter(Boolean);
}

/** One parenthesised list of literals starting at `from` (`(`); null when it is anything but literals. */
function literalList(text: string, from: number): { values: Value[]; end: number } | null {
  if (text[from] !== '(') return null;
  const values: Value[] = [];
  let at = from + 1;
  for (;;) {
    while (/\s/.test(text[at] ?? '')) at++;
    const char = text[at];
    if (char === '\'') {
      let value = '';
      for (at++; ; at++) {
        if (at >= text.length) return null;
        if (text[at] === '\'') {
          if (text[at + 1] === '\'') {
            value += '\'';
            at++;
            continue;
          }
          break;
        }
        value += text[at];
      }
      at++;
      values.push(value);
    } else {
      const literal = /^(?:-?\d+(?:\.\d+)?|null)\b/i.exec(text.slice(at));
      if (!literal) return null;
      values.push(/^null$/i.test(literal[0]) ? null : Number(literal[0]));
      at += literal[0].length;
    }
    while (/\s/.test(text[at] ?? '')) at++;
    if (text[at] === ',') {
      at++;
      continue;
    }
    if (text[at] === ')') return { values, end: at + 1 };
    return null;
  }
}

const key = (value: Value | undefined): string | null => (value === null || value === undefined ? null : String(value));
const status = (value: Value | undefined): TodoStatus | null => (typeof value === 'string' ? STATUS[value.trim().toLowerCase()] ?? null : null);

function insert(sql: string, rows: SqlTodoRows): boolean {
  const head = /^insert\s+(?:or\s+(?:replace|ignore)\s+)?into\s+todos\s*\(([^)]*)\)\s*values\s*/i.exec(sql);
  if (!head) return false;
  const replace = /^insert\s+or\s+replace/i.test(sql);
  const columns = head[1]!.split(',').map((name) => name.trim().toLowerCase());
  const idAt = columns.indexOf('id');
  const titleAt = columns.indexOf('title');
  if (idAt === -1 || titleAt === -1) return false;
  const statusAt = columns.indexOf('status');
  const parsed: Array<{ id: string; todo: SqlTodo }> = [];
  let at = head[0].length;
  for (;;) {
    const list = literalList(sql, at);
    if (!list || list.values.length !== columns.length) return false;
    const id = key(list.values[idAt]);
    const title = key(list.values[titleAt])?.trim();
    if (!id || !title) return false;
    parsed.push({ id, todo: { content: title, status: statusAt === -1 ? 'pending' : status(list.values[statusAt]) ?? 'pending' } });
    at = list.end;
    while (/\s/.test(sql[at] ?? '')) at++;
    if (sql[at] === ',') {
      at++;
      while (/\s/.test(sql[at] ?? '')) at++;
      continue;
    }
    break;
  }
  if (at < sql.length) return false;
  for (const { id, todo } of parsed) {
    if (replace || !rows.has(id)) rows.set(id, todo);
  }
  return true;
}

function ids(where: string): string[] | null {
  const one = /^id\s*=\s*'((?:[^']|'')*)'$/i.exec(where);
  if (one) return [one[1]!.replace(/''/g, '\'')];
  const many = /^id\s+in\s*(\(.*\))$/i.exec(where);
  if (!many) return null;
  const list = literalList(many[1]!, 0);
  return list && list.end === many[1]!.length && list.values.every((value) => typeof value === 'string') ? list.values.map(String) : null;
}

function update(sql: string, rows: SqlTodoRows): boolean {
  const match = /^update\s+todos\s+set\s+status\s*=\s*'([^']*)'(?:\s*,\s*updated_at\s*=\s*(?:current_timestamp|datetime\('now'\)))?\s+where\s+(.+)$/is.exec(sql);
  if (!match) return false;
  const next = status(match[1]);
  const targets = ids(match[2]!.trim());
  if (!next || !targets) return false;
  for (const id of targets) {
    const row = rows.get(id);
    if (row) rows.set(id, { ...row, status: next });
  }
  return true;
}

function remove(sql: string, rows: SqlTodoRows): boolean {
  const match = /^delete\s+from\s+todos(?:\s+where\s+(.+))?$/is.exec(sql);
  if (!match) return false;
  if (!match[1]) {
    rows.clear();
    return true;
  }
  const targets = ids(match[1].trim());
  if (!targets) return false;
  for (const id of targets) rows.delete(id);
  return true;
}

/**
 * Applies the todo statements in `query` to `rows` (the rows the CLI's table holds, as far as the engine has seen them)
 * and returns whether any statement changed them. Statements it cannot read leave `rows` as they were.
 */
export function applyTodoSql(query: string, rows: SqlTodoRows): boolean {
  let touched = false;
  for (const sql of statements(query)) {
    const before = [...rows];
    let ok = false;
    try {
      ok = insert(sql, rows) || update(sql, rows) || remove(sql, rows);
    } catch {
      ok = false;
    }
    if (!ok) {
      rows.clear();
      for (const [id, row] of before) rows.set(id, row);
    } else touched = true;
  }
  return touched;
}
