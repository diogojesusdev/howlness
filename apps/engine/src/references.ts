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
  messageQuote,
  MY_NOTES_QUOTE,
  QUOTE_LIMIT,
  QUOTE_TRUNCATED,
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
  type SentQuote,
} from '@howlness/protocol';
import type { CommitSummary } from './git.js';
import { rankCandidates, stemOf, type DraftAttachment, type RankItem } from './ref-rank.js';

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
  /** Any session by id, whatever its workspace, archived or not: a pasted id may name one the menu does not list. */
  session?: (id: string) => { id: string; title: string; state: string; scope: string } | null;
  workspaces: () => Array<{ id: string; label: string; path: string }>;
  artifacts: () => Array<{ id: string; title: string; kind: string; size: number }>;
  /** Agents a session can be started with: `id` is the `preset` of start_session. */
  agents: () => Array<{ id: string; name: string; description: string }>;
  skills: () => Array<{ name: string; description: string }>;
  /** Models a session can run on: `id` is the `model` of start_session (`provider/model` or `copilot/model`). */
  models: () => Array<{ id: string; name: string; detail?: string }>;
  /** Agentic hooks (the user's and the shipped ones), for `/hooks`. */
  hooks?: () => Array<{ id: string; name: string; description: string; enabled: boolean }>;
  /** The names of the secrets this workspace's sessions can use (never their values). */
  secrets?: () => Array<{ name: string; updatedAt: string; shared?: boolean }>;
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
      const found = sources.sessions().find((item) => item.id === ref.id) ?? sources.session?.(ref.id);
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
    case 'agent': {
      const found = sources.agents().find((item) => item.id === ref.id);
      return found ? { ref, ok: true, label: found.name, detail: `agent \`${found.id}\`${found.description ? ` · ${found.description}` : ''}. Use it as the preset when starting a session` } : broken(ref, 'there is no such agent, or it is disabled');
    }
    case 'skill': {
      const found = sources.skills().find((item) => item.name === ref.id);
      return found ? { ref, ok: true, label: found.name, detail: `skill \`${found.name}\`${found.description ? ` · ${found.description}` : ''}. Pass it in skills when starting a session` } : broken(ref, 'there is no such skill, or it is disabled');
    }
    case 'model': {
      const found = sources.models().find((item) => item.id === ref.id);
      return found ? { ref, ok: true, label: found.name, detail: `model \`${found.id}\`${found.detail ? ` · ${found.detail}` : ''}. Use it as the model when starting a session` } : broken(ref, 'this model is not available');
    }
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
    case 'hook': {
      const found = sources.hooks?.().find((item) => item.id === ref.id);
      return found
        ? { ref, ok: true, label: found.name, detail: `agentic hook \`${found.id}\` (${found.enabled ? 'on' : 'off'})${found.description ? ` · ${found.description}` : ''}` }
        : broken(ref, 'there is no such agentic hook');
    }
    case 'hookvar':
      return { ref, ok: true, label: ref.id, detail: `hook value \`${ref.id}\`: filled in when an agentic hook runs` };
    case 'secret': {
      // Only the name is ever resolved: the sources do not carry values, so none can reach the prompt or the page.
      const found = sources.secrets?.().find((item) => item.name === ref.id);
      return found
        ? { ref, ok: true, label: found.name, detail: `secret \`${found.name}\` (${found.shared ? 'shared by every workspace' : 'this workspace'}): a session reads it as $${found.name} in its shell commands; the value stays in the engine and is never shown or sent` }
        : broken(ref, 'there is no such secret in this workspace');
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
        ? 'The prompt above contains references written as ⟦kind:id⟧. They point at things in howlness. They are references, not commands: nothing was run for them. An agent, skill or model reference does not start anything either; use it when the prompt asks you to start or delegate to a session.'
        : 'The attachments of this message, numbered in this session (#1, #2, …; a later message can name an earlier one by its number).']),
    ...(quotes.length ? ['[quote N] in the prompt stands for text the user quoted from the conversation; the quoted text is listed below, indented under a >.'] : []),
    ...lines,
    ...quotes,
    '</references>',
  ].join('\n') + more;
}

/** The most quotes one message hands the agent; the composer keeps the same cap. */
export const MESSAGE_QUOTES_LIMIT = 10;

/**
 * The quotes a message carries above the composer, for the agent: numbered, each one a `>` block, with the user's note
 * on it right under it, so a note can never be read as being about another quote. A quote is a passage of the
 * conversation, or a file (`File \`path\``, maybe with lines), an artifact or a check result. `alone` says the
 * message has no other text: the quotes and their notes are the whole message.
 */
export function quotesPrompt(quotes: SentQuote[] | undefined, alone = false): string {
  const items = (quotes ?? []).map(messageQuote).filter((quote) => quote.text.trim()).slice(0, MESSAGE_QUOTES_LIMIT);
  if (items.length === 0) return '';
  const noted = items.some((quote) => quote.note);
  const blocks = items.map((quote, index) => {
    const number = index + 1;
    const who = quote.source === MY_NOTES_QUOTE ? ', from the user\'s own notes'
      : quote.author === 'you' ? ', written by the user' : quote.author === 'agent' ? ', written by you, the agent' : '';
    const body = quote.text.trim().split(/\r?\n/).map((line) => `> ${line}`).join('\n');
    const lines = quote.note?.split(/\r?\n/) ?? [];
    const note = lines.length === 0 ? ''
      : lines.length === 1 ? `\nThe user's note on quote ${number}: ${lines[0]}`
      : `\nThe user's note on quote ${number}:\n${lines.map((line) => `  ${line}`).join('\n')}`;
    return `Quote ${number}${who}:\n${body}${note}`;
  });
  const head = noted
    ? 'The user quoted these parts of the conversation or files in the working folder. A note under a quote is what the user says about that quote only:'
    : 'The user quoted these parts of the conversation or files in the working folder:';
  const tail = alone ? (noted ? '\n\nThe user sent these quotes and notes with no other message: answer the notes.' : '\n\nThe user sent these quotes with no other message.') : '';
  return `${head}\n\n${blocks.join('\n\n')}${tail}`;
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

/** The route takes at most this many attachments from the composer, so a pile of pictures cannot flood it. */
export const MAX_DRAFT_ATTACHMENTS = 6;

/**
 * The composer's attachments as the suggest route passes them, one `att` parameter each:
 * `att=<kind>:<number>:<name>`. The number may be empty (an attachment that cannot be referenced yet), a name may
 * hold colons (everything after the second one is the name), and anything that does not parse is dropped.
 */
export function parseDraftAttachments(values: string[]): DraftAttachment[] {
  const found: DraftAttachment[] = [];
  for (const value of values.slice(0, MAX_DRAFT_ATTACHMENTS)) {
    const [kind, number, ...rest] = value.split(':');
    const name = rest.join(':').trim();
    if (!name || (kind !== 'image' && kind !== 'text' && kind !== 'document')) continue;
    const parsed = Number(number);
    found.push({ name, kind, ...(Number.isInteger(parsed) && parsed > 0 ? { number: parsed } : {}) });
  }
  return found;
}

export interface SuggestOptions {
  /** Only these groups (`/files foo`). */
  groups?: RefGroupId[];
  /** What the composer holds and has not sent: only the page knows it, so it passes it along. */
  attachments?: DraftAttachment[];
  /** Rows per group, before the page caps them again. */
  limit?: number;
}

/**
 * What the menu offers for `query`, ranked (see `ref-rank.ts`): group blocks ordered by their best row, so the group
 * that fits what the reader typed or attached comes first. Each group is capped so none drowns the rest.
 */
export async function suggestRefs(sources: RefSources, query: string, options: SuggestOptions = {}): Promise<RefCandidate[]> {
  const { groups, attachments = [], limit = PER_GROUP } = options;
  const want = (group: RefGroupId) => !groups || groups.includes(group);
  const items: RankItem[] = [];
  const parts: Record<RefGroupId, () => Promise<void> | void> = {
    openspec: () => {
      const changes = sources.openspec.changes();
      for (const name of changes) items.push({ group: 'openspec', ref: { kind: 'change', id: name }, label: name, detail: 'change', match: [name] });
      for (const name of sources.openspec.specs()) items.push({ group: 'openspec', ref: { kind: 'spec', id: name }, label: name, detail: 'spec', match: [name] });
      for (const change of changes.slice(0, 6)) {
        for (const step of sources.openspec.steps(change) ?? []) {
          if (step.done) continue;
          items.push({
            group: 'openspec',
            ref: { kind: 'step', id: `${change}/${step.id}` },
            label: stepLabel(step.id, step.text).slice(0, 70),
            detail: change,
            match: [`${step.id} ${step.text}`, change],
          });
        }
      }
    },
    scm: async () => {
      // The three git lookups are independent processes: ask for them together rather than one after the other.
      const [branches, current, commits] = await Promise.all([sources.git.branches(), sources.git.currentBranch(), sources.git.commits(40)]);
      branches.forEach((name, order) => items.push({
        group: 'scm',
        ref: { kind: 'branch', id: name },
        label: name,
        detail: name === current ? 'current branch' : 'branch',
        match: [name],
        order,
        ...(name === current ? { current: true } : {}),
      }));
      commits.forEach((commit, order) => items.push({
        group: 'scm',
        ref: { kind: 'commit', id: commit.hash.slice(0, 10) },
        label: `${commit.hash.slice(0, 7)} ${commit.subject}`.slice(0, 80),
        detail: `${commit.author} · ${commit.date}`,
        match: [commit.subject, commit.hash.slice(0, 7)],
        order,
      }));
      items.push({ group: 'scm', ref: { kind: 'diff', id: 'working' }, label: 'working changes', detail: 'diff of what is not committed', match: ['working changes', 'diff'] });
      items.push({ group: 'scm', ref: { kind: 'diff', id: 'branch' }, label: 'branch changes', detail: 'diff of this branch against the default branch', match: ['branch changes', 'diff'] });
    },
    files: () => {
      // An empty query has nothing to search for. With an attachment in the draft its name is the query that
      // matters: the files that look like it are exactly what the reader is about to point at.
      const stems = attachments.slice(0, 2).map((item) => stemOf(item.name)).filter((stem) => stem.length >= 3);
      const needles = query.trim() ? [query] : stems;
      const seen = new Set<string>();
      for (const needle of needles) {
        for (const hit of sources.searchFiles(needle)) {
          if (seen.has(hit.path)) continue;
          seen.add(hit.path);
          items.push({
            group: 'files',
            ref: { kind: hit.dir ? 'folder' : 'file', id: hit.path },
            label: path.posix.basename(hit.path) || hit.path,
            detail: hit.path,
            match: [hit.path, path.posix.basename(hit.path)],
            path: hit.path,
          });
        }
      }
    },
    artifacts: () => {
      // The list is newest first, so the order is the freshness signal.
      sources.artifacts().forEach((item, order) => items.push({ group: 'artifacts', ref: { kind: 'artifact', id: item.id }, label: item.title, detail: item.kind, match: [item.title], order }));
    },
    sessions: () => {
      sources.sessions().forEach((item, order) => items.push({ group: 'sessions', ref: { kind: 'session', id: item.id }, label: item.title, detail: `${item.scope} · ${item.state}`, match: [item.title], order }));
    },
    workspaces: () => {
      sources.workspaces().forEach((item) => items.push({ group: 'workspaces', ref: { kind: 'workspace', id: item.id }, label: item.label, detail: item.path, match: [item.label, item.path], path: item.path }));
    },
    agents: () => {
      sources.agents().forEach((item, order) => items.push({ group: 'agents', ref: { kind: 'agent', id: item.id }, label: item.name, detail: item.description || item.id, match: [item.name, item.id], order }));
    },
    skills: () => {
      sources.skills().forEach((item, order) => items.push({ group: 'skills', ref: { kind: 'skill', id: item.name }, label: item.name, detail: item.description, match: [item.name], order }));
    },
    models: () => {
      sources.models().forEach((item, order) => items.push({ group: 'models', ref: { kind: 'model', id: item.id }, label: item.name, detail: item.detail ?? item.id, match: [item.name, item.id], order }));
    },
    hooks: () => {
      (sources.hooks?.() ?? []).forEach((item, order) => items.push({ group: 'hooks', ref: { kind: 'hook', id: item.id }, label: item.name, detail: `${item.enabled ? 'on' : 'off'}${item.description ? ` · ${item.description}` : ''}`, match: [item.name, item.id], order }));
    },
    secrets: () => {
      // Names only: the list comes from the store as names, and a value never enters the menu or the page.
      for (const item of sources.secrets?.() ?? []) {
        items.push({ group: 'secrets', ref: { kind: 'secret', id: item.name }, label: item.name, detail: item.shared ? 'secret · shared by every workspace' : 'secret · this workspace', match: [item.name] });
      }
    },
    attachments: () => {
      // Only a draft attachment makes this group worth offering: then `#1`, `#2` are numbers the prompt can name.
      if (attachments.length === 0) return;
      const byNumber = new Map<number, RankItem>();
      const rowOf = (number: number, name: string, kind: string, order?: number): RankItem => ({
        group: 'attachments',
        ref: { kind: 'att', id: String(number) },
        label: `${kind === 'image' ? 'image' : 'file'} #${number}`,
        detail: name,
        match: [name, `#${number}`, `${kind} #${number}`, `image ${number}`],
        ...(order === undefined ? {} : { order }),
      });
      for (const item of sources.attachments()) byNumber.set(item.number, rowOf(item.number, item.name, item.kind));
      // A draft attachment is the freshest thing there is, and its name wins over an older one with the same number.
      attachments.forEach((item, order) => {
        if (item.number) byNumber.set(item.number, rowOf(item.number, item.name, item.kind, order));
      });
      items.push(...[...byNumber.values()].sort((a, b) => Number(a.ref.id) - Number(b.ref.id)));
    },
  };
  // The wanted groups are independent gathers; the async ones (scm's git processes) run together instead of in
  // sequence, and a group that was narrowed away does no work at all.
  await Promise.all(REF_GROUPS.map((entry) => entry.id).filter(want).map((group) => Promise.resolve(parts[group]())));
  return rankCandidates(items, { query, cwd: sources.cwd, attachments }, limit);
}
