import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Scope } from '@howlness/protocol';

/**
 * Multi-repo workspaces (ADR-0056): a folder scope the app owns whose `members` are normal repo and folder scopes.
 * Every session of the workspace or of one of its repos is told about the other repos on each prompt whose picture
 * changed, and reads the workspace's shared instructions file. This module holds the pure parts: the instructions
 * file and the block a prompt carries.
 */

export const INSTRUCTIONS_FILE = 'instructions.md';
export const AUTO_START = '<!-- howlness:auto:start — howlness rewrites this block when the repos change; write outside it -->';
export const AUTO_END = '<!-- howlness:auto:end -->';
/** The longest instructions text a prompt carries; the rest is in the file. */
const MAX_INSTRUCTIONS = 8_000;
const MAX_PURPOSE = 240;

/** One repo of the workspace as the instructions and the prompt block name it. */
export interface MemberRepo {
  id: string;
  label: string;
  /** `host/owner/name` for a repo, or nothing for a folder. */
  remote?: string;
  path: string;
  /** False while the app has not cloned it yet. */
  onDisk: boolean;
  /** The first paragraph of its README, when there is one. */
  purpose?: string | null;
}

/** What the group lookups need from the scope store; `get` returns scopes decorated with their `group`. */
type ScopeLookup = { get(id: string): Scope | null | undefined };

/** The multi-repo workspace a session of `scopeId` belongs to: the workspace itself, or the one its repo is in. */
export function workspaceOf(scopes: ScopeLookup, scopeId: string): Scope | null {
  const own = scopes.get(scopeId);
  if (!own) return null;
  if (own.members) return own;
  return own.group ? scopes.get(own.group) ?? null : null;
}

/** The member scopes of a multi-repo workspace, in its order (members since removed are skipped). */
export function membersOf(scopes: ScopeLookup, group: Scope): Scope[] {
  return (group.members ?? []).map((id) => scopes.get(id)).filter((scope): scope is Scope => !!scope);
}

export function memberRepo(scope: Scope): MemberRepo {
  const onDisk = fs.existsSync(scope.path);
  return {
    id: scope.id,
    label: scope.label,
    remote: scope.kind === 'repo' && scope.host && scope.repo ? `${scope.host}/${scope.repo}` : undefined,
    path: scope.path,
    onDisk,
    purpose: onDisk ? readPurpose(scope.path) : null,
  };
}

/** The first prose paragraph of a folder's README (headings, badges, HTML and code are skipped), or null. */
export function readPurpose(dir: string): string | null {
  let text = '';
  for (const name of ['README.md', 'readme.md', 'README', 'README.markdown']) {
    try {
      text = fs.readFileSync(path.join(dir, name), 'utf8');
      break;
    } catch {
      // try the next name
    }
  }
  return text ? purposeOf(text) : null;
}

export function purposeOf(markdown: string): string | null {
  let inCode = false;
  const paragraph: string[] = [];
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('```')) {
      inCode = !inCode;
      if (paragraph.length) break;
      continue;
    }
    if (inCode) continue;
    const skip = !line || line.startsWith('#') || line.startsWith('<') || line.startsWith('![') || line.startsWith('[![')
      || line.startsWith('>') || /^[-=*_]{3,}$/.test(line);
    if (skip) {
      if (paragraph.length) break;
      continue;
    }
    paragraph.push(line);
  }
  const text = paragraph.join(' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return text.length > MAX_PURPOSE ? `${text.slice(0, MAX_PURPOSE - 1).trimEnd()}…` : text;
}

/** The block of the instructions file howlness owns: the list of repos. */
export function autoBlock(repos: MemberRepo[]): string {
  const lines = repos.length
    ? repos.map((repo) => `- **${repo.label}**${repo.remote ? ` (\`${repo.remote}\`)` : ''}${repo.purpose ? `: ${repo.purpose}` : ''}`)
    : ['- No repos yet. Add them from the workspace\'s menu.'];
  return [AUTO_START, '## Repos', '', ...lines, AUTO_END].join('\n');
}

/** The file a new workspace starts with: its name, the generated block, and a place for the user's own words. */
export function initialInstructions(label: string, repos: MemberRepo[]): string {
  return [
    `# ${label}`,
    '',
    autoBlock(repos),
    '',
    '## How these repos work together',
    '',
    '<!-- Write here what every session should know: which repo calls which, the contracts and shared types between them, '
      + 'and the order to change them in. howlness never rewrites this part. -->',
    '',
  ].join('\n');
}

/**
 * The file with its generated block replaced and everything else kept as it was. A file whose block was deleted gets
 * it back under its first heading (or at the top).
 */
export function refreshInstructions(previous: string | null, label: string, repos: MemberRepo[]): string {
  if (previous === null || !previous.trim()) return initialInstructions(label, repos);
  const block = autoBlock(repos);
  const start = previous.indexOf('<!-- howlness:auto:start');
  const end = start >= 0 ? previous.indexOf(AUTO_END, start) : -1;
  if (start >= 0 && end >= 0) return previous.slice(0, start) + block + previous.slice(end + AUTO_END.length);
  const lines = previous.split(/\r?\n/);
  const heading = lines.findIndex((line) => /^#\s/.test(line));
  if (heading < 0) return `${block}\n\n${previous}`;
  return [...lines.slice(0, heading + 1), '', block, ...lines.slice(heading + 1)].join('\n');
}

export function readInstructions(dir: string): string | null {
  try {
    return fs.readFileSync(path.join(dir, INSTRUCTIONS_FILE), 'utf8');
  } catch {
    return null;
  }
}

export function writeInstructions(dir: string, text: string): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, INSTRUCTIONS_FILE), text, 'utf8');
}

/** The version of the instructions text an editor started from, so a save over someone else's edit is refused. */
export function instructionsEtag(text: string): string {
  return createHash('sha1').update(text).digest('hex').slice(0, 16);
}

export interface WorkspaceContext {
  label: string;
  /** The workspace's own folder, where its instructions file is. */
  dir: string;
  repos: MemberRepo[];
  /** The repo the session works in, or null for a session of the workspace itself. */
  here: string | null;
  instructions: string | null;
}

/**
 * What a session of the workspace (or of one of its repos) is told about the others. It is static on purpose (repos,
 * paths and instructions, no session states), so it is sent again only when one of those changes; the live sessions
 * are a list_sessions call away.
 */
export function workspaceBlock(context: WorkspaceContext): string {
  const hub = context.here === null;
  const repoLines = context.repos.map((repo) => {
    const where = repo.onDisk ? repo.path : `${repo.path} (not cloned yet: start a session there and the app clones it)`;
    const mark = repo.id === context.here ? ' ← this session works here' : '';
    return `- ${repo.label}${repo.remote ? ` (${repo.remote})` : ''}: ${where}${mark}`;
  });
  const instructions = context.instructions?.trim() ?? '';
  const clipped = instructions.length > MAX_INSTRUCTIONS
    ? `${instructions.slice(0, MAX_INSTRUCTIONS)}\n… (cut here: read the rest in ${path.join(context.dir, INSTRUCTIONS_FILE)})`
    : instructions;
  return [
    '<multi_repo_workspace>',
    hub
      ? `This session belongs to the multi-repo workspace "${context.label}" itself, not to one repo. Its repos:`
      : `This repo is part of the multi-repo workspace "${context.label}". Its repos:`,
    ...repoLines,
    '',
    'These repos are built to work together. Without being asked:',
    '- When you review, plan, fix or check a change, check the other repos it touches too: the API contracts, calls, shared types '
      + 'and configuration across repos. Read their files at the paths above; those clones may be on another branch than yours '
      + '(`git -C <path> status` says which). A change that breaks another repo is not done.',
    hub
      ? '- Read any repo here, but do not edit their files from this session: for a change in a repo, start a session in that repo '
        + '(start_session with `repo`) and give it the whole request.'
      : '- Do not edit another repo\'s files from here: to change one, start a session in it (start_session with `repo`), '
        + 'or message the session already working there.',
    '- list_sessions shows the sessions of every repo in this workspace. You may start, message, stop, rename and archive '
      + 'them as if they were in your own repo; no per-turn limits apply inside this workspace, so do not loop.',
    `- The shared instructions are in ${path.join(context.dir, INSTRUCTIONS_FILE)}. The block between the howlness:auto markers is `
      + 'generated; the rest is the user\'s and wins over anything else here. When you learn how the repos connect, you may add it '
      + 'there, keeping the user\'s words.',
    ...(clipped ? ['', 'Shared instructions:', clipped] : []),
    '</multi_repo_workspace>',
  ].join('\n');
}
