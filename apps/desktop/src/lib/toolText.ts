/**
 * What a tool row shows. A collapsed row is the only thing a reader sees of a call, so it drops what the session
 * header already says (the folder the calls ran in), keeps the end of a long path rather than its start, and hands the
 * whole line to the tooltip. Pure: the session root is a parameter, so a row can be tested without the store.
 */

/** The text a tool card shows for a call, shared with the in-session search so both read the same words. */
export function toolArgText(args: unknown): string {
  if (args === undefined || args === null) return '';
  if (typeof args === 'string') return args;
  try {
    const value = args as Record<string, unknown>;
    if (typeof value.command === 'string') return value.command;
    if (typeof value.path === 'string') return value.path;
    if (typeof value.query === 'string') return value.query;
    if (typeof value.expression === 'string') return value.expression;
    return JSON.stringify(value, null, 2);
  } catch {
    return String(args);
  }
}

/** The name a card shows: `mcp__server__tool` reads as `server · tool`. */
export function toolDisplayName(name: string): string {
  const mcp = mcpParts(name);
  return mcp ? `${mcp.server} · ${mcp.tool}` : name;
}

/** The server and tool of an `mcp__server__tool` name; null for any other tool. */
export function mcpParts(name: string): { server: string; tool: string } | null {
  if (!name.startsWith('mcp__')) return null;
  const [, server, ...tool] = name.split('__');
  return { server: server || 'mcp', tool: tool.join('__') };
}

/** The root as one separator style without a trailing slash, so a Windows path and a typed one compare. */
function rootBase(root: string): string {
  return root.replace(/[\\/]+/g, '/').replace(/\/+$/, '');
}

/** `cd "<folder>" && ` or `cd '<folder>'; ` at the start of a shell command. */
const CD_PREFIX = /^\s*cd\s+(?:"([^"]*)"|'([^']*)'|(\S+))\s*(?:&&|;)\s*/;

/**
 * Drops a leading `cd <root> && ` (or `; `) from a command: the step group says once where it ran, instead of every row
 * repeating it. A `cd` into any other folder stays, because everything after it then means something relative to it.
 */
export function stripRootCd(command: string, root: string): string {
  const match = CD_PREFIX.exec(command);
  if (!match) return command;
  const dir = match[1] ?? match[2] ?? match[3] ?? '';
  const base = rootBase(root);
  if (!base || rootBase(dir).toLowerCase() !== base.toLowerCase()) return command;
  return command.slice(match[0].length);
}

/** The root as a pattern matching either separator, and only as whole path segments. */
function rootPattern(root: string, withSlash: boolean): RegExp | null {
  const base = rootBase(root);
  if (!base) return null;
  const body = base.split('/').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]+');
  return new RegExp(`${body}${withSlash ? '[\\\\/]+' : ''}`, 'gi');
}

/** Takes the session's own folder out of the paths in a line: `C:/x/apps/a.ts` reads as `apps/a.ts`. */
export function relativeToRoot(text: string, root: string): string {
  const pattern = rootPattern(root, true);
  return pattern ? text.replace(pattern, '') : text;
}

/** A path run in a line: at least three parts, so prose and plain commands are left alone. */
const PATH_RUN = /(?:[A-Za-z]:)?[\w.@+-]+(?:[\\/][\w.@+-]+){2,}/g;
/** A path longer than this is shown by its end. */
const PATH_MAX = 40;
/** How much of a row's line is shown, as the row always did. */
const ROW_MAX = 160;

/** `apps/desktop/src/lib/components/ChatView.svelte` reads as `…/components/ChatView.svelte`: its end is what tells them apart. */
export function shortPath(path: string, keep = 2): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= keep + 1) return path;
  return `…/${parts.slice(-keep).join('/')}`;
}

/**
 * A path in a header slot (the workspace's folder): its first segment and its last ones, with the middle cut out, so the
 * drive and the folder the sessions run in both survive. The whole path belongs in the element's tooltip.
 */
export function midPath(path: string, max = 32, keep = 2): string {
  const clean = path.replace(/[\\/]+$/, '');
  if (clean.length <= max) return clean;
  const parts = clean.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= keep + 1) return clean;
  const sep = clean.includes('\\') ? '\\' : '/';
  const root = clean.startsWith('/') ? '/' : '';
  return `${root}${parts[0]}${sep}…${sep}${parts.slice(-keep).join(sep)}`;
}

/** Cuts the middle out of the long paths in a line, so the end survives where a tail ellipsis would eat it. */
export function cutPaths(text: string, max = PATH_MAX): string {
  return text.replace(PATH_RUN, (path: string, offset: number) => {
    // A URL is one address, not a path that reads better by its end.
    if (text.slice(Math.max(0, offset - 1), offset) === '/') return path;
    return path.length > max ? shortPath(path) : path;
  });
}

/**
 * The call's own first line. The engine titles a call with that line cut at 140 characters, which loses the end of a
 * long command; the arguments still have all of it, so they win when the title is only their beginning.
 */
function callLine(title: string, args: unknown): string {
  const own = title.trim();
  const fromArgs = toolArgText(args).split('\n')[0]?.trim() ?? '';
  if (!fromArgs) return own;
  return own && !fromArgs.startsWith(own) ? own : fromArgs;
}

/** The row's whole line, for its tooltip: the root and the long paths are still spelled out in full. */
export function toolRowTitle(title: string, args: unknown): string {
  return callLine(title, args);
}

/** The one line a collapsed tool row shows: the session root taken out, paths inside it relative, long paths by their end. */
export function toolRowText(title: string, args: unknown, root: string, max = ROW_MAX): string {
  const line = cutPaths(relativeToRoot(stripRootCd(callLine(title, args), root), root));
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** Whether this call's row would repeat the session root, so its group can say the root once in its header instead. */
export function toolShowsRoot(title: string, args: unknown, root: string): boolean {
  if (!rootBase(root)) return false;
  const line = callLine(title, args);
  return stripRootCd(line, root) !== line || relativeToRoot(line, root) !== line;
}

/** The last folder of the session root: the chip a step group wears when its rows ran there. */
export function rootLabel(root: string): string {
  return rootBase(root).split('/').pop() || root;
}

const OUTCOME_MAX = 70;

/** What a failed card says when the backend gave no reason (the engine writes the same text). */
export const TOOL_FAILED_EMPTY = 'The tool failed without returning a message';

/** The reason a call failed, for the card's Error section: its text, or the plain note when it came back empty. Null while it did not fail. */
export function toolFailure(ok: boolean | undefined, resultText: string | undefined): string | null {
  if (ok !== false) return null;
  return resultText?.trim() ? resultText : TOOL_FAILED_EMPTY;
}

const firstLine = (text: string): string => text.split('\n').map((line) => line.trim()).find(Boolean) ?? '';
const nonEmptyLines = (text: string): number => text.split('\n').filter((line) => line.trim()).length;
const clipLine = (text: string, max = OUTCOME_MAX): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

/**
 * What a finished call came to, in a few words for the end of its row, so a reader scanning a group does not open every
 * row to learn whether it found anything: a failure says why, a read how long it was, a search how many hits, a command
 * how much it printed. A call that is still running, or whose result says nothing worth a row, has none.
 */
export function toolOutcome(name: string, ok: boolean | undefined, resultText: string | undefined): string {
  if (ok === undefined && !resultText) return '';
  const text = (resultText ?? '').trim();
  if (ok === false) return clipLine(firstLine(text) || 'failed');
  const tool = name.toLowerCase();
  if (tool.startsWith('mcp__')) return '';
  // The plan tools answer with the whole list: the row already draws it, so the outcome says nothing.
  if (tool.includes('todo_write') || tool.includes('todo_tick') || tool.startsWith('set_') || tool.includes('edit') || tool.includes('write')) return '';
  if (tool.includes('read')) return text ? plural(text.split('\n').length, 'line') : 'empty';
  if (tool.includes('grep') || tool.includes('find') || tool.includes('glob') || tool === 'ls') {
    const count = nonEmptyLines(text);
    return count === 0 || /^no (matches|files|results)/i.test(text) ? 'nothing found' : plural(count, 'result');
  }
  if (tool.includes('bash') || tool.includes('shell') || tool.includes('power')) {
    const lines = nonEmptyLines(text);
    if (lines === 0) return 'no output';
    return lines === 1 ? clipLine(firstLine(text)) : `${plural(lines, 'line')} of output`;
  }
  return '';
}

export interface TodoLine {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
}

/** The steps a `todo_write` call carries, as the plan tool would store them; anything else in the list is dropped. */
export function todoLines(args: unknown): TodoLine[] {
  const list = (args as { todos?: unknown } | null | undefined)?.todos;
  if (!Array.isArray(list)) return [];
  const lines: TodoLine[] = [];
  for (const entry of list) {
    const content = typeof (entry as { content?: unknown })?.content === 'string' ? (entry as { content: string }).content.trim() : '';
    if (!content) continue;
    const status = (entry as { status?: unknown }).status;
    lines.push({ content, status: status === 'completed' || status === 'in_progress' ? status : 'pending' });
  }
  return lines;
}

/**
 * The row text of the plan tools, which say more than their raw arguments: the list as "3/7 done" with the step in
 * progress, the goal as its objective and status. Null for any other tool, which uses the call line.
 */
export function planToolText(name: string, args: unknown): string | null {
  if (name === 'todo_write') {
    const lines = todoLines(args);
    if (lines.length === 0) return 'todo list cleared';
    const done = lines.filter((line) => line.status === 'completed').length;
    const current = lines.find((line) => line.status === 'in_progress');
    return `${done}/${lines.length} done${current ? ` · ▸ ${current.content}` : ''}`;
  }
  if (name === 'todo_tick') {
    const value = (args ?? {}) as { step?: unknown; content?: unknown; status?: unknown };
    const step = typeof value.step === 'number' ? `step ${value.step}` : typeof value.content === 'string' && value.content.trim() ? value.content.trim() : '';
    if (!step) return null;
    const status = typeof value.status === 'string' ? value.status.replace('_', ' ') : 'completed';
    return `${step} · ${status}`;
  }
  if (name === 'set_goal') {
    const value = (args ?? {}) as { objective?: unknown; status?: unknown };
    const objective = typeof value.objective === 'string' ? value.objective.trim() : '';
    if (!objective) return 'goal cleared';
    return `${objective}${typeof value.status === 'string' && value.status !== 'active' ? ` (${value.status})` : ''}`;
  }
  return null;
}
