import type { TimelineItem } from '@howlness/protocol';
import type { IconName } from './icons';
import { cutPaths, mcpParts, planToolText, relativeToRoot, testSummary, toolArgText, toolOutcome } from './toolText';

/**
 * What a step of the session log says: plain words for what a call does ("Read route.ts, lines 1–90"), the files it
 * touched and what it came to. The description the agent gave with a command wins; without one the words come from the
 * call itself, so sessions of every backend, and old ones, read the same way. The call as it ran is one click away.
 */

export type ToolItem = Extract<TimelineItem, { kind: 'tool' }>;
export type StepKind = 'read' | 'search' | 'list' | 'edit' | 'write' | 'delete' | 'move' | 'run' | 'web' | 'browser' | 'delegate' | 'plan' | 'mcp' | 'other';

/** A file one step read or changed. `created` is set only when the call says so. */
export interface StepFile { path: string; changed: boolean; added: number; removed: number; created?: boolean; deleted?: boolean }

const argsOf = (item: ToolItem): Record<string, unknown> =>
  (item.args && typeof item.args === 'object' && !Array.isArray(item.args) ? item.args : {}) as Record<string, unknown>;
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : null);
const clip = (value: string, max: number): string => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);
const capital = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export const fileName = (path: string): string => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;

/** howlness's own tools without the prefix a Copilot session reaches them by. */
const bareName = (name: string): string => name.toLowerCase().replace(/^(?:mcp__)?howlness(?:__|-|\/)/, '');

/** What kind of step a call is. Copilot names a search `other` and a file glob `read`, so a bare pattern decides first. */
export function stepKind(item: ToolItem): StepKind {
  const name = bareName(item.name);
  const args = argsOf(item);
  if (name.startsWith('mcp__')) return 'mcp';
  if (/^(todo_|set_goal)/.test(name)) return 'plan';
  if (name.startsWith('ui_')) return 'browser';
  if (/bash|shell|execute|^start_command$/.test(name)) return 'run';
  if (text(args.pattern) && /^(tool|other|read|grep|glob|find|search)/.test(name)) return 'search';
  if (/^(web|fetch)/.test(name)) return 'web';
  if (/^read(_file)?$/.test(name)) return 'read';
  if (/^(grep|glob|find|search)$/.test(name)) return 'search';
  if (name === 'ls') return 'list';
  if (/^(edit|multiedit|apply_patch|str_replace)/.test(name)) return 'edit';
  if (/^(write|create)(_file)?$/.test(name)) return 'write';
  if (name === 'delete' || name === 'move') return name;
  if (/^(task|delegate|spawn|run_approach|subagent)/.test(name)) return 'delegate';
  return 'other';
}

const ICONS: Record<StepKind, IconName> = {
  read: 'file-text', search: 'search', list: 'folder', edit: 'pencil', write: 'pencil', delete: 'trash', move: 'pencil', run: 'terminal',
  web: 'globe', browser: 'globe', delegate: 'git-fork', plan: 'circle-check', mcp: 'plug', other: 'wrench',
};
export const stepIcon = (item: ToolItem): IconName => {
  const name = bareName(item.name);
  if (name === 'skill' || (name === 'tool' && /^using skill:\s*\S/i.test(item.title))) return 'skill';
  return ICONS[stepKind(item)];
};

// ---------- commands ----------

/** Splits a command line outside its quotes at `&&`, `||`, `;`, newlines (into commands) or `|` (into a pipeline). */
function splitCommand(command: string, separators: RegExp): string[] {
  const parts: string[] = [];
  let quote = '';
  let from = 0;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (quote) {
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    const match = separators.exec(command.slice(index, index + 2));
    if (!match) continue;
    parts.push(command.slice(from, index));
    index += match[0].length - 1;
    from = index + 1;
  }
  parts.push(command.slice(from));
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** The words of one command, quotes taken off and redirections dropped. */
function words(command: string): string[] {
  const plain = command.replace(/\s\d?>{1,2}\s*(?:&\d|"[^"]*"|'[^']*'|\S+)/g, ' ');
  return [...plain.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((match) => match[1] ?? match[2] ?? match[3] ?? '');
}

const isFlag = (word: string): boolean => /^-/.test(word);
const operands = (list: string[]): string[] => list.filter((word) => word && !isFlag(word));
const looksLikeFile = (word: string): boolean => /[\w-]\.[A-Za-z][\w]*$/.test(word) && !/^https?:/.test(word);

const GIT: Record<string, string> = {
  status: 'Check git status', log: 'Look at recent commits', diff: 'Look at the changes', show: 'Look at a commit', add: 'Stage changes',
  commit: 'Commit the changes', push: 'Push the branch', pull: 'Pull the latest changes', fetch: 'Fetch the latest changes', checkout: 'Switch branch',
  switch: 'Switch branch', branch: 'Check branches', rebase: 'Rebase the branch', merge: 'Merge a branch', stash: 'Set changes aside', restore: 'Restore files', blame: 'Look at who changed what',
};
const RUNNERS = new Set(['npx', 'rtk', 'sudo', 'time', '&', 'bunx', 'pnpx']);
const READERS = /^(cat|type|get-content|gc|head|tail|less|more|bat|nl)$/;
const SEARCHERS = /^(grep|egrep|rg|ag|select-string|sls|findstr)$/;
const TESTERS = /^(vitest|jest|pytest|mocha|playwright|phpunit|rspec)$/;

interface CommandStep { phrase: string; reads?: string }

/** One command in plain words; the command itself when it is none of the common ones. */
function commandStep(segment: string): CommandStep | null {
  const [head = '', next = ''] = splitCommand(segment, /^\|/);
  let list = words(head);
  while (list.length > 1 && (RUNNERS.has(list[0].toLowerCase()) || /^\w+=/.test(list[0]))) list = list.slice(1);
  const [first = '', ...rest] = list;
  const program = fileName(first).toLowerCase().replace(/\.(exe|cmd|ps1)$/, '');
  if (!program || /^(cd|set-location|pushd|popd|echo|printf|write-output|write-host|export|set|true|sleep|start-sleep|exit|#.*|\$.*)$/.test(program)) return null;
  const args = operands(rest);
  if (program === 'git') {
    const verb = operands(rest.filter((word, index) => rest[index - 1] !== '-C'))[0] ?? '';
    return { phrase: GIT[verb] ?? `Run git ${verb}`.trim() };
  }
  if (READERS.test(program)) {
    if (/>\s*\S/.test(head.replace(/\d?>\s*(&\d|\/dev\/null)/g, ''))) return { phrase: 'Write a file' };
    const file = args.filter((word) => !/^\d+$/.test(word)).pop();
    return file ? { phrase: `Read ${fileName(file)}`, reads: file } : null;
  }
  if (program === 'sed') {
    const file = args.filter(looksLikeFile).pop();
    if (!file) return { phrase: 'Run sed' };
    if (rest.some((word) => /^-i/.test(word))) return { phrase: `Edit ${fileName(file)}` };
    const range = /^(\d+),(\d+)p$/.exec(args[0] ?? '');
    return { phrase: `Read ${fileName(file)}${range ? `, lines ${range[1]}–${range[2]}` : ''}`, reads: file };
  }
  if (SEARCHERS.test(program)) {
    const named = rest.findIndex((word) => /^-(pattern|e)$/i.test(word));
    const pattern = named >= 0 ? rest[named + 1] : args[0];
    return { phrase: pattern ? `Search for “${clip(pattern, 50)}”` : 'Search the files' };
  }
  // Listing files only to search in them (`Get-ChildItem … | Select-String …`) is the search.
  if (/^(ls|dir|get-childitem|gci|find|fd)$/.test(program) && SEARCHERS.test((words(next)[0] ?? '').toLowerCase())) return commandStep(next);
  if (/^(ls|dir|get-childitem|gci|tree)$/.test(program)) return { phrase: args[0] && args[0] !== '.' ? `List files in ${fileName(args[0])}` : 'List files' };
  if (/^(find|fd)$/.test(program)) return { phrase: 'Find files' };
  const script = /^(npm|pnpm|yarn|bun)$/.test(program) ? (args[0] === 'run' ? args[1] ?? '' : args[0] ?? '') : '';
  if (TESTERS.test(program) || /^test\b/.test(script) || (/^(go|cargo|dotnet|gradle|mvn)$/.test(program) && args[0] === 'test')
    || (/^python\d?$/.test(program) && rest.includes('pytest'))) {
    const file = args.filter(looksLikeFile).pop();
    return { phrase: file ? `Run the tests in ${fileName(file)}` : 'Run the tests' };
  }
  if (/^(install|ci|add|i)$/.test(script)) return { phrase: 'Install packages' };
  if (script) return { phrase: `Run the ${script} script` };
  if (program === 'tsc' || program === 'svelte-check') return { phrase: 'Check the types' };
  if (/^(mkdir|new-item)$/.test(program)) return { phrase: 'Create a folder or file' };
  if (/^(rm|remove-item|del|rmdir)$/.test(program)) return { phrase: args[0] ? `Delete ${fileName(args[0])}` : 'Delete files' };
  if (/^(node|python\d?|deno|bun|tsx|ruby|pwsh|powershell|bash|sh)$/.test(program)) {
    const file = args.find(looksLikeFile);
    return { phrase: file ? `Run ${fileName(file)}` : 'Run a short script' };
  }
  return { phrase: `Run ${clip(cutPaths(head), 70)}` };
}

/** The commands of a call in order, without what only sets them up (a `cd`, an `echo`, a variable). */
function commandSteps(command: string): CommandStep[] {
  // A heredoc's body is input, not commands.
  const source = command.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g, '$3').replace(/\s*<<-?\s*['"]?\w+['"]?[\s\S]*$/, '');
  return splitCommand(source, /^(?:&&|\|\||;|\n)/).map(commandStep).filter((step): step is CommandStep => step !== null);
}

/** A shell command in plain words: its first two things, and how many more there are. */
export function commandPhrase(command: string): string {
  const phrases = [...new Set(commandSteps(command).map((step) => step.phrase))];
  if (phrases.length === 0) return command.trim() ? `Run ${clip(command.trim().split('\n')[0], 70)}` : 'Run a command';
  const [first, second] = phrases;
  if (!second) return first;
  return `${first} and ${second.charAt(0).toLowerCase()}${second.slice(1)}${phrases.length > 2 ? `, +${phrases.length - 2} more` : ''}`;
}

// ---------- files ----------

const lines = (value: string): string[] => (value ? value.replace(/\n$/, '').split('\n') : []);

/** Lines added and removed between two texts, ignoring what they share at both ends. */
export function lineChange(before: string, after: string): { added: number; removed: number } {
  const a = lines(before);
  const b = lines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  return { added: b.length - start - end, removed: a.length - start - end };
}

/** The files of a `*** Begin Patch` text (how Copilot's OpenAI models edit), with the lines each gained and lost. */
export function patchFiles(patch: string): StepFile[] {
  const files: StepFile[] = [];
  for (const line of patch.split('\n')) {
    const head = /^\*\*\* (Update|Add|Delete) File: (.+?)\s*$/.exec(line);
    if (head) {
      files.push({ path: head[2], changed: true, added: 0, removed: 0, ...(head[1] === 'Add' ? { created: true } : head[1] === 'Delete' ? { deleted: true } : {}) });
      continue;
    }
    const file = files[files.length - 1];
    if (!file || line.startsWith('***')) continue;
    if (line.startsWith('+')) file.added += 1;
    else if (line.startsWith('-')) file.removed += 1;
  }
  return files;
}

const pick = (value: Record<string, unknown>, keys: string[]): string => {
  for (const key of keys) if (typeof value[key] === 'string') return value[key] as string;
  return '';
};
const BEFORE = ['oldText', 'old_str', 'old_string'];
const AFTER = ['newText', 'new_str', 'new_string'];

function readFiles(item: ToolItem): StepFile[] {
  const kind = stepKind(item);
  const args = argsOf(item);
  if (kind === 'run') {
    return commandSteps(text(args.command)).flatMap((step) => (step.reads && looksLikeFile(step.reads) ? [{ path: step.reads, changed: false, added: 0, removed: 0 }] : []));
  }
  if (kind !== 'read' && kind !== 'edit' && kind !== 'write' && kind !== 'delete') return [];
  const patch = typeof item.args === 'string' ? item.args : text(args.patch) || text(args.input);
  if (patch.includes('*** Begin Patch')) return patchFiles(patch);
  const path = text(args.path) || text(args.file_path) || text(args.filePath) || text(args.fileName);
  if (!path) return [];
  if (kind === 'read') return [{ path, changed: false, added: 0, removed: 0 }];
  if (kind === 'delete') return [{ path, changed: true, added: 0, removed: 0, deleted: true }];
  if (typeof args.file_text === 'string') return [{ path, changed: true, added: lines(args.file_text).length, removed: 0, created: true }];
  if (kind === 'write') return [{ path, changed: true, added: lines(pick(args, ['content'])).length, removed: 0 }];
  const edits = Array.isArray(args.edits) ? args.edits.filter((edit): edit is Record<string, unknown> => !!edit && typeof edit === 'object') : [args];
  const total = edits.map((edit) => lineChange(pick(edit, BEFORE), pick(edit, AFTER)))
    .reduce((sum, change) => ({ added: sum.added + change.added, removed: sum.removed + change.removed }), { added: 0, removed: 0 });
  return [{ path, changed: true, ...total }];
}

/** Read once per call: a call's arguments do not change once it has started, and every new row asks again. */
const fileCache = new WeakMap<object, StepFile[]>();

/** The files a call read or changed, as the call named them. */
export function stepFiles(item: ToolItem): StepFile[] {
  let files = fileCache.get(item);
  if (!files) {
    files = readFiles(item);
    fileCache.set(item, files);
  }
  return files;
}

/** A path as the session sees it: relative to its folder, with forward slashes. */
const shownPath = (path: string, root: string): string => relativeToRoot(path, root).replace(/\\/g, '/').replace(/^\.\//, '');

/** The files a run of steps touched, each once: changed ones first with their line counts, then the ones only read. */
export function filesOf(items: readonly TimelineItem[], root: string): { changed: StepFile[]; read: StepFile[] } {
  const all = new Map<string, StepFile>();
  for (const item of items) {
    // A failed edit changed nothing, and one still running has not yet.
    if (item.kind !== 'tool' || item.ok === false) continue;
    for (const file of stepFiles(item)) {
      if (file.changed && item.ok === undefined) continue;
      const path = shownPath(file.path, root);
      const known = all.get(path.toLowerCase());
      if (!known) { all.set(path.toLowerCase(), { ...file, path }); continue; }
      known.changed ||= file.changed;
      known.added += file.added;
      known.removed += file.removed;
      if (file.created) known.created = true;
      if (file.deleted) known.deleted = true;
    }
  }
  const files = [...all.values()];
  return { changed: files.filter((file) => file.changed), read: files.filter((file) => !file.changed) };
}

/** "+18 −3", "new", "deleted": how much a file changed. */
export function changeLabel(file: Pick<StepFile, 'added' | 'removed' | 'created' | 'deleted'>): string {
  if (file.deleted) return 'deleted';
  if (file.created) return 'new';
  return [file.added ? `+${file.added}` : '', file.removed ? `−${file.removed}` : ''].filter(Boolean).join(' ');
}

// ---------- the step's words ----------

const names = (files: StepFile[]): string => {
  const list = files.map((file) => fileName(file.path));
  return list.length > 2 ? `${list[0]} and ${list.length - 1} more files` : list.join(' and ');
};

function lineRange(args: Record<string, unknown>): string {
  const range = Array.isArray(args.view_range) ? args.view_range : null;
  const from = range ? count(range[0]) : count(args.offset) ?? (count(args.limit) ? 1 : null);
  const to = range ? count(range[1]) : from && count(args.limit) ? from + (count(args.limit) ?? 1) - 1 : null;
  if (!from) return '';
  return to ? `, lines ${from}–${to}` : `, from line ${from}`;
}

/** The text of a step's row. */
export function stepPhrase(item: ToolItem, root = ''): string {
  const args = argsOf(item);
  const kind = stepKind(item);
  const files = stepFiles(item);
  const title = item.title.trim();
  switch (kind) {
    case 'run': {
      const said = text(args.description).split('\n')[0].replace(/[.\s]+$/, '');
      return said ? capital(clip(said, 140)) : commandPhrase(relativeToRoot(text(args.command) || toolArgText(item.args) || title, root));
    }
    case 'read': return files.length ? `Read ${names(files)}${lineRange(args)}` : title || 'Read a file';
    case 'edit': return files.length ? `Edit ${names(files)}` : 'Edit a file';
    case 'write': return files.length ? `${files[0].created ? 'Create' : 'Write'} ${names(files)}` : 'Write a file';
    case 'delete': return files.length ? `Delete ${names(files)}` : title || 'Delete a file';
    case 'move': return title && title !== 'move' ? title : 'Move a file';
    case 'search': {
      const pattern = text(args.pattern) || text(args.query);
      if (!pattern) return title || 'Search the files';
      const isGlob = /^(find|glob|read)/.test(bareName(item.name));
      return isGlob ? `Find files matching ${clip(pattern, 60)}` : `Search for “${clip(pattern, 60)}”`;
    }
    case 'list': return text(args.path) && text(args.path) !== '.' ? `List files in ${shownPath(text(args.path), root)}` : 'List files';
    case 'web': {
      if (text(args.query)) return `Search the web for “${clip(text(args.query), 80)}”`;
      return text(args.url) ? `Open ${clip(text(args.url).replace(/^https?:\/\//, ''), 80)}` : title || 'Open a web page';
    }
    case 'plan': return `Plan: ${planToolText(bareName(item.name), item.args) ?? 'updated'}`;
    case 'mcp': {
      const mcp = mcpParts(item.name);
      const about = pick(args, ['query', 'title', 'name', 'id', 'key', 'path', 'url']);
      return `${mcp ? `${mcp.server} · ${mcp.tool.replace(/_/g, ' ')}` : item.name}${about ? ` · ${clip(about, 60)}` : ''}`;
    }
    case 'delegate': {
      const task = text(args.description) || text(args.task) || text(args.prompt);
      return task ? `Hand over: ${clip(task.split('\n')[0], 100)}` : 'Hand work to a sub-agent';
    }
    default: {
      const label = capital(bareName(item.name).replace(/_/g, ' '));
      const own = bareName(item.name);
      const about = text(args.description) || (title && title.toLowerCase() !== own && !title.startsWith('{') ? title : '');
      if (own === 'tool' || own === 'other') return about || 'Use a tool';
      return about ? `${label} · ${clip(cutPaths(relativeToRoot(about, root)), 100)}` : label;
    }
  }
}

/** What the step came to, for the end of its row: why it failed, its test counts, its hits or its changed lines. */
export function stepOutcome(item: ToolItem): string {
  const kind = stepKind(item);
  if (item.ok === true && (kind === 'edit' || kind === 'write')) {
    const { changed } = filesOf([item], '');
    const total = changed.reduce((sum, file) => ({ added: sum.added + file.added, removed: sum.removed + file.removed }), { added: 0, removed: 0 });
    return changed.length === 1 ? changeLabel(changed[0]) : changeLabel(total);
  }
  if (kind === 'run' && item.ok !== undefined) {
    const tests = testSummary(item.resultText ?? '');
    if (tests) return tests;
    // A command that only looks at something has its answer in its output: one stray line of it says nothing here.
    const steps = item.ok ? commandSteps(text((item.args as Record<string, unknown> | null)?.command)) : [];
    if (steps.length && steps.every((step) => /^(Read|List|Look|Find|Check git) ?/.test(step.phrase))) return '';
  }
  return toolOutcome(kind === 'search' ? 'grep' : kind === 'run' ? 'bash' : item.name, item.ok, item.resultText);
}

/** What a run of steps did, for one that nothing else names: "Read 4 files, edited cart.ts, ran 3 commands". */
export function stepsSummary(items: readonly TimelineItem[], root = ''): string {
  const tools = items.filter((item): item is ToolItem => item.kind === 'tool' && stepKind(item) !== 'plan');
  if (tools.length === 0) return 'Updated the plan';
  if (tools.length === 1) return stepPhrase(tools[0], root);
  const kinds = new Map<StepKind, number>();
  for (const tool of tools) kinds.set(stepKind(tool), (kinds.get(stepKind(tool)) ?? 0) + 1);
  const { changed } = filesOf(tools, root);
  const readFilesOnly = new Set(tools.filter((tool) => stepKind(tool) === 'read').flatMap((tool) => stepFiles(tool).map((file) => file.path))).size;
  const searches = (kinds.get('search') ?? 0) + (kinds.get('list') ?? 0);
  const known = (kinds.get('read') ?? 0) + searches + (kinds.get('edit') ?? 0) + (kinds.get('write') ?? 0) + (kinds.get('run') ?? 0);
  const parts = [
    changed.length ? `edited ${changed.length > 2 ? plural(changed.length, 'file') : names(changed)}` : '',
    readFilesOnly ? `read ${plural(readFilesOnly, 'file')}` : '',
    searches ? 'searched the files' : '',
    kinds.get('run') ? `ran ${plural(kinds.get('run') ?? 0, 'command')}` : '',
    tools.length > known ? `used ${plural(tools.length - known, known ? 'other tool' : 'tool')}` : '',
  ].filter(Boolean);
  return capital(parts.slice(0, 3).join(', ')) || plural(tools.length, 'step');
}
