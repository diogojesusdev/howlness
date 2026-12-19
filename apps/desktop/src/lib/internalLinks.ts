import { SETTINGS_SECTIONS, type SettingsSection } from '@howlness/protocol';

/**
 * Targets a message can point at inside howlness: a file of the session's folder, a session, an OpenSpec change.
 * Pure parsing only (no store), so it is unit-tested; `openInternal.ts` acts on a target.
 */
export type InternalTarget =
  | { kind: 'file'; path: string; from: number | null; to: number | null }
  | { kind: 'session'; id: string }
  | { kind: 'change'; id: string }
  | { kind: 'artifact'; id: string }
  | { kind: 'pr'; host: string | null; repo: string; number: number }
  | { kind: 'jira'; key: string }
  | { kind: 'task'; change: string | null; id: string }
  | { kind: 'settings'; level: 'app' | 'workspace'; section: SettingsSection; name: string | null };

export interface RefItem {
  target: InternalTarget;
  label: string;
}

function range(value: string): { from: number | null; to: number | null } {
  const match = /^L?(\d+)(?:-L?(\d+))?$/i.exec(value.trim());
  return match ? { from: Number(match[1]), to: match[2] ? Number(match[2]) : null } : { from: null, to: null };
}

const JIRA_KEY = /^[A-Z][A-Z0-9]+-\d+$/;

/** `[host/]owner/repo/21`, `[host/]owner/repo#21`, or a pull request URL. */
export function parsePrRef(value: string): Extract<InternalTarget, { kind: 'pr' }> | null {
  const text = value.trim();
  const url = /^https?:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\/(\d+)/i.exec(text);
  if (url) return { kind: 'pr', host: url[1]!.toLowerCase(), repo: `${url[2]}/${url[3]}`, number: Number(url[4]) };
  const parts = text.replace(/#(\d+)$/, '/$1').split('/').filter(Boolean);
  const number = Number(parts.pop());
  if (!Number.isInteger(number) || number <= 0) return null;
  if (parts.length === 2) return { kind: 'pr', host: null, repo: parts.join('/'), number };
  if (parts.length === 3 && parts[0]!.includes('.')) return { kind: 'pr', host: parts[0]!.toLowerCase(), repo: `${parts[1]}/${parts[2]}`, number };
  return null;
}

/** [change/]10.3: the change is optional; the session's own change fills it in. */
export function parseTaskRef(value: string): Extract<InternalTarget, { kind: 'task' }> | null {
  const match = /^(?:(.+?)\/)?(\d+(?:\.\d+)*)$/.exec(value.trim());
  return match ? { kind: 'task', change: match[1] ?? null, id: match[2]! } : null;
}

/** `<app|workspace>/<skills|agents|mcp|cli|hooks>[/<name>]`: the Capabilities list a link opens, and the entry it filters to. */
export function parseSettingsRef(value: string): Extract<InternalTarget, { kind: 'settings' }> | null {
  const [level, section, ...rest] = value.trim().replace(/^\/+/, '').split('/');
  if (level !== 'app' && level !== 'workspace') return null;
  if (!(SETTINGS_SECTIONS as readonly string[]).includes(section ?? '')) return null;
  const name = rest.join('/').trim();
  return { kind: 'settings', level, section: section as SettingsSection, name: name || null };
}

/**
 * `howlness:file/src/a.ts#L10-20`, `howlness:session/<id>`, `howlness:change/<id>`, `howlness:artifact/<id>`,
 * `howlness:pr/[host/]owner/repo/21`, `howlness:jira/SPRINT-123`, `howlness:task/[change/]10.3`,
 * `howlness:settings/<app|workspace>/<skills|agents|mcp|cli>[/<name>]`.
 */
export function parseInternalHref(href: string): InternalTarget | null {
  const match = /^howlness:(file|session|change|artifact|pr|jira|task|settings)\/(.+)$/i.exec(String(href ?? '').trim());
  if (!match) return null;
  const kind = match[1]!.toLowerCase();
  let rest = match[2]!;
  if (kind === 'settings') {
    const parts = rest.split('/').map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
    return parseSettingsRef(parts.join('/'));
  }
  try {
    rest = decodeURIComponent(rest);
  } catch {
    // keep the raw text
  }
  if (kind === 'pr') return parsePrRef(rest);
  if (kind === 'task') return parseTaskRef(rest);
  if (kind === 'jira') {
    const key = rest.trim().toUpperCase();
    return JIRA_KEY.test(key) ? { kind: 'jira', key } : null;
  }
  if (kind === 'file') {
    const [path = '', hash = ''] = rest.split('#', 2);
    if (!path.trim()) return null;
    return { kind: 'file', path: path.replace(/^\.\//, ''), ...range(hash) };
  }
  const id = rest.trim();
  return id ? { kind: kind as 'session' | 'change' | 'artifact', id } : null;
}

/** Hosts a path in code that starts with one of these is a web address, not a file. */
const WEB_HOST = /^[\w-]+\.(com|org|net|io|dev|app|ai|co|gov|edu)$/i;

/** Explicit local destinations need not belong to the current workspace. */
export function isOutsideFilePath(path: string): boolean {
  return /^(?:[A-Za-z]:[\\/]|[\\/]|\.{2}[\\/])/.test(path) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(path);
}

/** Local markdown links, including file URLs; web URLs are never rewritten as workspace files. */
export function fileOfHref(href: string): Extract<InternalTarget, { kind: 'file' }> | null {
  let value = href.trim();
  if (/^file:/i.test(value)) {
    try {
      const url = new URL(value);
      if (url.protocol !== 'file:' || url.hostname && url.hostname !== 'localhost') return null;
      value = decodeURIComponent(url.pathname).replace(/^\/([A-Za-z]:\/)/, '$1') + url.hash;
    } catch {
      return null;
    }
  } else {
    if (/^[A-Za-z][\w+.-]*:/.test(value) && !/^[A-Za-z]:[\\/]/.test(value)) return null;
    try { value = decodeURIComponent(value); } catch { return null; }
  }
  const [path = '', hash = ''] = value.split('#', 2);
  if (!path || /[\r\n<>]/.test(path)) return null;
  if (!isOutsideFilePath(path) && !fileOfCode(path) && !/^[\w@.+-]+\.[A-Za-z]\w{0,9}$/.test(path)) return null;
  return { kind: 'file', path: path.replace(/^\.\//, ''), ...range(hash) };
}

/**
 * A file the agent wrote as inline code: `apps/engine/src/plan.ts`, `src/a.ts:139-169`, `src/a.ts#L10`. It becomes the
 * same link as `howlness:file/...` (click to open, hover to see the lines), so the agent does not have to remember
 * to write one. A local path with an extension counts when it has a folder, a line number, or `resolve` names
 * exactly one workspace file of it: `index.ts` alone (with no resolver, or an ambiguous one), `v1.2.3`, `a/b` and
 * web URLs stay plain code.
 */
export function fileOfCode(text: string, resolve?: BareFileResolver): Extract<InternalTarget, { kind: 'file' }> | null {
  const value = String(text ?? '').trim().replace(/\\/g, '/');
  const match = /^((?:[A-Za-z]:\/|\/)?[\w@.+-]+(?:\/[\w@.+-]+)*\/|\/)?([\w@+-][\w@.+-]*\.[A-Za-z][\w]{0,9})(?:(?::|#L?)(\d+)(?:-L?(\d+))?)?(?::\d+)?$/.exec(value);
  if (!match) return null;
  const [, folder = '', name = '', from, to] = match;
  const lines = { from: from ? Number(from) : null, to: to ? Number(to) : null };
  // A name with no folder is a file only when the workspace has exactly one of it; that path is what opens. With a
  // resolver its answer is final (a line number does not make an ambiguous `index.ts:12` a file), and without one the
  // old rule stands: a line number alone is enough.
  if (!folder && resolve) {
    const resolved = resolve(name);
    return resolved ? { kind: 'file', path: resolved, ...lines } : null;
  }
  if (!folder && !from) return null;
  const path = `${folder}${name}`;
  if (WEB_HOST.test(path.split('/')[0] ?? '')) return null;
  return { kind: 'file', path: path.replace(/^\.\//, ''), ...lines };
}

/**
 * A file name written without its folder (`PromptEditor.svelte`) resolves through this: the workspace-relative path
 * of the one file of that name, or null when the workspace has none or several. Exactness lives here, not in the
 * caller, so a name that is not the only one of its kind stays plain code.
 */
export type BareFileResolver = (name: string) => string | null;

/**
 * Whether a file path a message points at resolves to an existing file. The render stays synchronous: `has` answers
 * from what is already known, and unknown counts as absent so a missing file is never clickable; `key` covers the
 * answers and the context they were resolved in, so markdown's render cache re-renders when an answer arrives.
 */
export interface FileExistsLookup {
  key: string;
  has(path: string): boolean;
}

/** The map a `BareFileResolver` is built on: a file name → every workspace path that ends in it. Pure. */
export function bareFilePaths(paths: readonly string[]): Map<string, string[]> {
  const byName = new Map<string, string[]>();
  for (const full of paths) {
    const name = full.slice(full.lastIndexOf('/') + 1);
    if (!name) continue;
    const known = byName.get(name);
    if (known) known.push(full);
    else byName.set(name, [full]);
  }
  return byName;
}

/** The one workspace path named `name`, or null when the file name is missing or ambiguous there. */
export function uniqueBarePath(index: Map<string, string[]>, name: string): string | null {
  const paths = index.get(name);
  return paths && paths.length === 1 ? paths[0]! : null;
}

/** Branch names that carry a second segment (`feature/SPRINT-1-x`), so the path of a blob URL starts after both. */
const BRANCH_PREFIX = /^(feature|features|bugfix|hotfix|fix|chore|release|releases|howl|copilot|dependabot|renovate)$/i;

/**
 * A file the agent linked on GitHub: `https://host/owner/repo/blob/<branch>/<path>#L9-L13`. The branch is not in the
 * checkout's path, so it is dropped; a branch with a slash is only recognised by its usual prefix (`feature/`).
 */
export function fileOfBlobUrl(href: string): Extract<InternalTarget, { kind: 'file' }> | null {
  const match = /^https?:\/\/[^/]+\/[^/]+\/[^/]+\/blob\/([^?#]+)(?:\?[^#]*)?(?:#(.*))?$/i.exec(String(href ?? '').trim());
  if (!match) return null;
  const parts = match[1]!.split('/').filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });
  const skip = parts[0] && BRANCH_PREFIX.test(parts[0]) ? 2 : 1;
  const path = parts.slice(skip).join('/');
  if (!path || path.includes('..')) return null;
  const hash = match[2] ?? '';
  return { kind: 'file', path, ...range(/^L?\d+(?:-L?\d+)?$/i.test(hash) ? hash : '') };
}

/** The `howlness:file` link of a parsed file target, as inline code writes it. */
export function fileCodeHrefOf(file: Extract<InternalTarget, { kind: 'file' }>): string {
  return `howlness:file/${file.path}${file.from ? `#L${file.from}${file.to ? `-${file.to}` : ''}` : ''}`;
}

/** The `howlness:file` link of a file written as inline code, or null when the text is not one. */
export function fileCodeHref(text: string, resolve?: BareFileResolver): string | null {
  const file = fileOfCode(text, resolve);
  return file ? fileCodeHrefOf(file) : null;
}

/**
 * One line of a `howl-refs` block: `file: src/a.ts:10-20 | label`, `session: <id> | label`, `change: <id> | label`,
 * `artifact: <id> | label`, `pr: owner/repo#21 | label`, `jira: SPRINT-123 | label`, `task: 10.3 | label`,
 * `settings: workspace/mcp/kubernetes | label`.
 */
export function parseRefLine(line: string): RefItem | null {
  const match = /^\s*[-*]?\s*(file|session|change|artifact|pr|jira|task|settings)\s*:\s*([^|]+?)\s*(?:\|\s*(.+?))?\s*$/i.exec(String(line ?? ''));
  if (!match) return null;
  const kind = match[1]!.toLowerCase();
  const value = match[2]!.trim();
  const label = match[3]?.trim();
  if (kind === 'settings') {
    const target = parseSettingsRef(value);
    return target ? { target, label: label ?? value } : null;
  }
  if (kind === 'pr' || kind === 'task') {
    const target = kind === 'pr' ? parsePrRef(value) : parseTaskRef(value);
    return target ? { target, label: label ?? value } : null;
  }
  if (kind === 'jira') {
    const key = value.toUpperCase();
    return JIRA_KEY.test(key) ? { target: { kind: 'jira', key }, label: label ?? key } : null;
  }
  if (kind === 'file') {
    const found = /^(.*?)(?::(\d+)(?:-(\d+))?)?$/.exec(value);
    const path = (found?.[1] ?? '').trim().replace(/^\.\//, '');
    if (!path) return null;
    const from = found?.[2] ? Number(found[2]) : null;
    const to = found?.[3] ? Number(found[3]) : null;
    return { target: { kind: 'file', path, from, to }, label: label ?? value };
  }
  return { target: { kind: kind as 'session' | 'change' | 'artifact', id: value }, label: label ?? value };
}

export function parseRefs(body: string): RefItem[] {
  return String(body ?? '').split(/\r?\n/).map(parseRefLine).filter((item): item is RefItem => item !== null);
}
