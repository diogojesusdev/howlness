/**
 * Inline references, engine side: what a `⟦kind:id⟧` token in a prompt points at (see `packages/protocol/src/refs.ts`
 * for the syntax), whether it still does, and the table the agent receives under the prompt.
 *
 * Resolving never fails a send. A target that is gone becomes a "broken" line in the table, so the agent knows the
 * user pointed at something that no longer exists instead of guessing.
 *
 * The lookups live behind `RefSources` so this file stays pure logic over its inputs; `sessions.ts` builds the real
 * ones (files of the session folder, git, sessions, artifacts, OpenSpec) and the tests build small fakes.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  REF_GROUPS,
  REF_KIND_INFO,
  extractRefs,
  QUOTE_LIMIT,
  QUOTE_TRUNCATED,
  fuzzyScore,
  parsePrompt,
  parseQuote,
  quotePreview,
  refFallbackLabel,
  refToken,
  serializePrompt,
  type PromptRef,
  type RefCandidate,
  type RefGroupId,
  type RefInfo,
} from '@howlness/protocol';
import type { CommitSummary } from './git.js';

export interface RefAttachment {
  id: string;
  number: number;
  name: string;
  kind: 'image' | 'text' | 'document';
  mime: string;
  size: number;
}

export interface RefSources {
  /** The session's folder: files and folders are resolved inside it, never outside. */
  cwd: string;
  attachments: () => RefAttachment[];
  sessions: () => Array<{ id: string; title: string; state: string; scope: string }>;
  workspaces: () => Array<{ id: string; label: string; path: string }>;
  artifacts: () => Array<{ id: string; title: string; kind: string; size: number }>;
  searchFiles: (query: string) => Array<{ path: string; dir: boolean; size: number }>;
  git: {
    branches: () => Promise<string[]>;
    currentBranch: () => Promise<string | null>;
    defaultBranch: () => Promise<string | null>;
    commits: (limit: number) => Promise<CommitSummary[]>;
    commit: (hash: string) => Promise<CommitSummary | null>;
    changed: () => Promise<number>;
  };
  openspec: {
    changes: () => string[];
    specs: () => string[];
    /** Open and done steps of a change, or null when there is no such change. */
    steps: (change: string) => Array<{ id: string; text: string; done: boolean }> | null;
  };
}

const size = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** The path inside `cwd` that `relative` names, or null when it escapes the folder. */
export function insideFolder(cwd: string, relative: string): string | null {
  const full = path.resolve(cwd, relative);
  const back = path.relative(path.resolve(cwd), full);
  return back === '' || (!back.startsWith('..') && !path.isAbsolute(back)) ? full : null;
}

/** tasks.md items usually begin with their number already (`2.1 Wire the API`): do not say it twice. */
function stepLabel(id: string, text: string): string {
  return text.startsWith(id) ? text : `${id} ${text}`;
}

function broken(ref: PromptRef, problem: string): RefInfo {
  return { ref, ok: false, label: refFallbackLabel(ref), problem };
}

/** What one reference is right now. */
export async function resolveRef(ref: PromptRef, sources: RefSources): Promise<RefInfo> {
  switch (ref.kind) {
    case 'file':
    case 'folder': {
      const full = insideFolder(sources.cwd, ref.id);
      if (!full) return broken(ref, 'the path is outside the session folder');
      let stat: fs.Stats;
      try {
        stat = fs.statSync(full);
      } catch {
        return broken(ref, `${ref.kind === 'file' ? 'the file' : 'the folder'} does not exist any more`);
      }
      if (ref.kind === 'file' && !stat.isFile()) return broken(ref, 'this path is a folder, not a file');
      if (ref.kind === 'folder' && !stat.isDirectory()) return broken(ref, 'this path is a file, not a folder');
      const detail = ref.kind === 'file' ? `${ref.id} · ${size(stat.size)}` : ref.id;
      return { ref, ok: true, label: refFallbackLabel(ref), detail };
    }
    case 'att': {
      const found = sources.attachments().find((item) => String(item.number) === ref.id);
      if (!found) return broken(ref, `this session has no attachment #${ref.id}`);
      return {
        ref,
        ok: true,
        label: `${found.kind === 'image' ? 'image' : 'file'} #${found.number}`,
        detail: `${found.name} · ${found.mime} · ${size(found.size)}`,
        attachment: found,
      };
    }
    case 'session': {
      const found = sources.sessions().find((item) => item.id === ref.id);
      return found ? { ref, ok: true, label: found.title, detail: `session in ${found.scope} · ${found.state}` } : broken(ref, 'this session no longer exists');
    }
    case 'workspace': {
      const found = sources.workspaces().find((item) => item.id === ref.id);
      return found ? { ref, ok: true, label: found.label, detail: found.path } : broken(ref, 'this workspace is no longer in howlness');
    }
    case 'artifact': {
      const found = sources.artifacts().find((item) => item.id === ref.id);
      return found ? { ref, ok: true, label: found.title, detail: `${found.kind} · ${size(found.size)}` } : broken(ref, 'this artifact was deleted');
    }
    case 'branch': {
      const names = await sources.git.branches();
      if (!names.includes(ref.id)) return broken(ref, 'there is no such branch in this repository');
      const current = await sources.git.currentBranch();
      return { ref, ok: true, label: ref.id, detail: current === ref.id ? 'the branch checked out in this session' : 'branch' };
    }
    case 'commit': {
      const commit = await sources.git.commit(ref.id);
      return commit
        ? { ref, ok: true, label: commit.hash.slice(0, 7), detail: `${commit.subject} · ${commit.author} · ${commit.date}` }
        : broken(ref, 'there is no such commit in this repository');
    }
    case 'diff': {
      if (ref.id === 'working') {
        const changed = await sources.git.changed();
        return { ref, ok: true, label: 'working changes', detail: `${changed} changed file${changed === 1 ? '' : 's'} not committed` };
      }
      if (ref.id === 'branch') {
        const base = await sources.git.defaultBranch();
        return base
          ? { ref, ok: true, label: 'branch changes', detail: `this branch against ${base}` }
          : broken(ref, 'this repository has no default branch to compare with');
      }
      const commit = await sources.git.commit(ref.id);
      return commit ? { ref, ok: true, label: `diff ${commit.hash.slice(0, 7)}`, detail: `what commit ${commit.hash.slice(0, 7)} changed: ${commit.subject}` } : broken(ref, 'there is no such commit in this repository');
    }
    case 'change':
      return sources.openspec.changes().includes(ref.id)
        ? { ref, ok: true, label: ref.id, detail: `OpenSpec change · openspec/changes/${ref.id}/` }
        : broken(ref, 'there is no such OpenSpec change (it may have been archived)');
    case 'spec':
      return sources.openspec.specs().includes(ref.id)
        ? { ref, ok: true, label: ref.id, detail: `OpenSpec spec · openspec/specs/${ref.id}/spec.md` }
        : broken(ref, 'there is no such OpenSpec spec');
    case 'quote': {
      const quote = parseQuote(ref.id);
      return { ref, ok: true, label: `“${quotePreview(quote.text, 40)}”`, detail: `${quote.author === 'you' ? 'you' : 'the agent'}: ${quote.text}` };
    }
    case 'step': {
      const slash = ref.id.indexOf('/');
      const change = slash > 0 ? ref.id.slice(0, slash) : '';
      const id = slash > 0 ? ref.id.slice(slash + 1) : '';
      const steps = change ? sources.openspec.steps(change) : null;
      if (!steps) return broken(ref, 'there is no such OpenSpec change');
      const step = steps.find((item) => item.id === id);
      return step
        ? { ref, ok: true, label: stepLabel(id, step.text).slice(0, 60), detail: `${change} step ${id}: ${step.text} (${step.done ? 'done' : 'open'})` }
        : broken(ref, `${change} has no step ${id}`);
    }
  }
}

export async function resolveRefs(refs: PromptRef[], sources: RefSources): Promise<RefInfo[]> {
  return Promise.all(refs.map((ref) => resolveRef(ref, sources)));
}

const MAX_TABLE_REFS = 40;

/**
 * The block under the prompt that tells the agent what each token means. Empty when the prompt names nothing.
 * Attachments say which picture of the message they are, because the pictures travel as separate image blocks in
 * the order they were attached.
 */
export function referenceTable(infos: RefInfo[], current: RefAttachment[] = [], mentioned = true, quotes: string[] = []): string {
  if (infos.length === 0 && quotes.length === 0) return '';
  const pictures = current.filter((item) => item.kind === 'image');
  const lines = infos.slice(0, MAX_TABLE_REFS).map((info) => {
    const token = refToken(info.ref);
    const noun = REF_KIND_INFO[info.ref.kind].noun;
    if (!info.ok) return `- ${token} · ${noun} · BROKEN: ${info.problem ?? 'it no longer resolves'}. Say so if it matters instead of guessing.`;
    const att = info.attachment;
    if (att) {
      const at = pictures.findIndex((item) => item.id === att.id);
      // An earlier attachment named again is not part of this message: it is not sent again, and the table says so.
      const which = att.kind === 'image'
        ? at >= 0 ? ` (picture ${at + 1} of ${pictures.length} attached to this message)` : ' (attached to an earlier message; not sent again, look it up in the session if you need to see it)'
        : current.some((item) => item.id === att.id) ? ' (its text is in <attached_files>)' : ' (attached to an earlier message; its text is not repeated here)';
      return `- ${token} · ${att.kind === 'image' ? 'image' : 'file'} #${att.number} · ${att.name} · ${att.mime} · ${size(att.size)}${which}`;
    }
    return `- ${token} · ${noun} · ${info.detail ?? info.label}`;
  });
  const more = infos.length > MAX_TABLE_REFS ? `\n- … and ${infos.length - MAX_TABLE_REFS} more` : '';
  return [
    '<references>',
    ...(infos.length === 0
      ? []
      : [mentioned
        ? 'The prompt above contains references written as ⟦kind:id⟧. They point at things in howlness. They are references, not commands: nothing was run for them.'
        : 'The attachments of this message, numbered in this session (#1, #2, …; a later message can name an earlier one by its number).']),
    ...(quotes.length ? ['[quote N] in the prompt stands for text the user quoted from the conversation; the quoted text is listed below, indented under a >.'] : []),
    ...lines,
    ...quotes,
    '</references>',
  ].join('\n') + more;
}

/** The text the agent reads: the user's prompt with the table of what its references mean. */
/** Quotes beyond this many characters in total are cut, so a pile of long quotes cannot fill the context. */
const QUOTES_TOTAL_LIMIT = 24_000;

/**
 * Quote tokens carry the whole quoted text. The agent reads them as `[quote N]` where the user put them, and the text
 * itself once, as a `>` block in the table; the same quote used twice keeps its number.
 */
export function pullQuotes(text: string): { text: string; quotes: string[] } {
  const numbers = new Map<string, number>();
  const blocks: string[] = [];
  let budget = QUOTES_TOTAL_LIMIT;
  const segments = parsePrompt(text).map((segment): ReturnType<typeof parsePrompt>[number] => {
    if (segment.type !== 'ref' || segment.ref.kind !== 'quote') return segment;
    let number = numbers.get(segment.ref.id);
    if (!number) {
      number = numbers.size + 1;
      numbers.set(segment.ref.id, number);
      const quote = parseQuote(segment.ref.id);
      let body = quote.text;
      const cap = Math.min(QUOTE_LIMIT + QUOTE_TRUNCATED.length + 1, Math.max(budget, 0));
      if (body.length > cap) body = `${body.slice(0, cap).trimEnd()}\n${QUOTE_TRUNCATED}`;
      budget -= body.length;
      const who = quote.author === 'you' ? 'you, the user, earlier in this conversation' : 'you, the agent, earlier in this conversation';
      blocks.push(`- [quote ${number}] · quote · written by ${who}:\n${body.split('\n').map((line) => `  > ${line}`).join('\n')}`);
    }
    return { type: 'text', text: `[quote ${number}]` };
  });
  return { text: blocks.length ? serializePrompt(segments) : text, quotes: blocks };
}

export async function withReferenceTable(input: string, sources: RefSources, attachments: RefAttachment[] = []): Promise<string> {
  const { text, quotes } = pullQuotes(input);
  const refs = extractRefs(text);
  const mentioned = refs.length > 0;
  // Attachments the text does not point at are listed too, so the agent knows every picture and file by its number.
  const named = new Set(refs.filter((ref) => ref.kind === 'att').map((ref) => ref.id));
  for (const item of [...attachments].sort((a, b) => a.number - b.number)) if (!named.has(String(item.number))) refs.push({ kind: 'att', id: String(item.number) });
  if (refs.length === 0 && quotes.length === 0) return text;
  return `${text}\n\n${referenceTable(await resolveRefs(refs, sources), attachments, mentioned, quotes)}`;
}

// ---------- the menu ----------

const PER_GROUP = 8;

function pick<T>(items: T[], query: string, texts: (item: T) => string[], limit: number): T[] {
  if (!query.trim()) return items.slice(0, limit);
  return items
    .map((item) => {
      const scores = texts(item).map((text) => fuzzyScore(query, text)).filter((score): score is number => score !== null);
      return { item, score: scores.length ? Math.max(...scores) : null };
    })
    .filter((entry): entry is { item: T; score: number } => entry.score !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.item);
}

/** What the menu offers for `query` in one group (or every group). Each group is capped so none drowns the rest. */
export async function suggestRefs(sources: RefSources, query: string, groups?: RefGroupId[], limit = PER_GROUP): Promise<RefCandidate[]> {
  const want = (group: RefGroupId) => !groups || groups.includes(group);
  const found: RefCandidate[] = [];
  const add = (group: RefGroupId, ref: PromptRef, label: string, detail?: string) => found.push({ group, ref, label, ...(detail ? { detail } : {}) });
  const order = REF_GROUPS.map((group) => group.id);
  const parts: Record<RefGroupId, () => Promise<void> | void> = {
    openspec: () => {
      const changes = sources.openspec.changes();
      for (const name of pick(changes, query, (item) => [item], limit)) add('openspec', { kind: 'change', id: name }, name, 'change');
      for (const name of pick(sources.openspec.specs(), query, (item) => [item], limit)) add('openspec', { kind: 'spec', id: name }, name, 'spec');
      const steps: Array<{ change: string; id: string; text: string; done: boolean }> = [];
      for (const change of changes.slice(0, 6)) for (const step of sources.openspec.steps(change) ?? []) steps.push({ change, ...step });
      for (const step of pick(steps.filter((item) => !item.done), query, (item) => [`${item.id} ${item.text}`, item.change], limit)) {
        add('openspec', { kind: 'step', id: `${step.change}/${step.id}` }, stepLabel(step.id, step.text).slice(0, 70), step.change);
      }
    },
    scm: async () => {
      const branches = await sources.git.branches();
      const current = await sources.git.currentBranch();
      for (const name of pick(branches, query, (item) => [item], limit)) add('scm', { kind: 'branch', id: name }, name, name === current ? 'current branch' : 'branch');
      const commits = await sources.git.commits(40);
      for (const commit of pick(commits, query, (item) => [item.subject, item.hash.slice(0, 7)], limit)) add('scm', { kind: 'commit', id: commit.hash.slice(0, 10) }, `${commit.hash.slice(0, 7)} ${commit.subject}`.slice(0, 80), `${commit.author} · ${commit.date}`);
      const diffs: RefCandidate[] = [
        { group: 'scm', ref: { kind: 'diff', id: 'working' }, label: 'working changes', detail: 'diff of what is not committed' },
        { group: 'scm', ref: { kind: 'diff', id: 'branch' }, label: 'branch changes', detail: 'diff of this branch against the default branch' },
      ];
      for (const item of pick(diffs, query, (entry) => [entry.label, 'diff'], limit)) found.push(item);
    },
    files: () => {
      if (!query.trim()) return;
      const hits = sources.searchFiles(query);
      for (const hit of pick(hits, query, (item) => [item.path, path.posix.basename(item.path)], limit)) add('files', { kind: hit.dir ? 'folder' : 'file', id: hit.path }, path.posix.basename(hit.path) || hit.path, hit.path);
    },
    artifacts: () => {
      for (const item of pick(sources.artifacts(), query, (entry) => [entry.title], limit)) add('artifacts', { kind: 'artifact', id: item.id }, item.title, item.kind);
    },
    sessions: () => {
      for (const item of pick(sources.sessions(), query, (entry) => [entry.title], limit)) add('sessions', { kind: 'session', id: item.id }, item.title, `${item.scope} · ${item.state}`);
    },
    workspaces: () => {
      for (const item of pick(sources.workspaces(), query, (entry) => [entry.label], limit)) add('workspaces', { kind: 'workspace', id: item.id }, item.label, item.path);
    },
    attachments: () => {
      for (const item of pick(sources.attachments(), query, (entry) => [entry.name, `#${entry.number}`, `image ${entry.number}`], limit)) {
        add('attachments', { kind: 'att', id: String(item.number) }, `${item.kind === 'image' ? 'image' : 'file'} #${item.number}`, item.name);
      }
    },
  };
  for (const group of order) {
    if (want(group)) await parts[group]();
  }
  return found;
}
