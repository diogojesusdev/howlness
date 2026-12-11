/**
 * Targets a message can point at inside howlness: a file of the session's folder, a session, an OpenSpec change.
 * Pure parsing only (no store), so it is unit-tested; `openInternal.ts` acts on a target.
 */
export type InternalTarget =
  | { kind: 'file'; path: string; from: number | null; to: number | null }
  | { kind: 'session'; id: string }
  | { kind: 'change'; id: string }
  | { kind: 'artifact'; id: string };

export interface RefItem {
  target: InternalTarget;
  label: string;
}

function range(value: string): { from: number | null; to: number | null } {
  const match = /^L?(\d+)(?:-L?(\d+))?$/i.exec(value.trim());
  return match ? { from: Number(match[1]), to: match[2] ? Number(match[2]) : null } : { from: null, to: null };
}

/** `howlness:file/src/a.ts#L10-20`, `howlness:session/<id>`, `howlness:change/<id>`, `howlness:artifact/<id>`. */
export function parseInternalHref(href: string): InternalTarget | null {
  const match = /^howlness:(file|session|change|artifact)\/(.+)$/i.exec(String(href ?? '').trim());
  if (!match) return null;
  const kind = match[1]!.toLowerCase();
  let rest = match[2]!;
  try {
    rest = decodeURIComponent(rest);
  } catch {
    // keep the raw text
  }
  if (kind === 'file') {
    const [path = '', hash = ''] = rest.split('#', 2);
    if (!path.trim() || path.includes('..')) return null;
    return { kind: 'file', path: path.replace(/^\.?\//, ''), ...range(hash) };
  }
  const id = rest.trim();
  return id ? { kind: kind as 'session' | 'change' | 'artifact', id } : null;
}

/** One line of a `mai-refs` block: `file: src/a.ts:10-20 | label`, `session: <id> | label`, `change: <id> | label`, `artifact: <id> | label`. */
export function parseRefLine(line: string): RefItem | null {
  const match = /^\s*[-*]?\s*(file|session|change|artifact)\s*:\s*([^|]+?)\s*(?:\|\s*(.+?))?\s*$/i.exec(String(line ?? ''));
  if (!match) return null;
  const kind = match[1]!.toLowerCase();
  const value = match[2]!.trim();
  const label = match[3]?.trim();
  if (kind === 'file') {
    const found = /^(.*?)(?::(\d+)(?:-(\d+))?)?$/.exec(value);
    const path = (found?.[1] ?? '').trim().replace(/^\.?\//, '');
    if (!path || path.includes('..')) return null;
    const from = found?.[2] ? Number(found[2]) : null;
    const to = found?.[3] ? Number(found[3]) : null;
    return { target: { kind: 'file', path, from, to }, label: label ?? value };
  }
  return { target: { kind: kind as 'session' | 'change' | 'artifact', id: value }, label: label ?? value };
}

export function parseRefs(body: string): RefItem[] {
  return String(body ?? '').split(/\r?\n/).map(parseRefLine).filter((item): item is RefItem => item !== null);
}
