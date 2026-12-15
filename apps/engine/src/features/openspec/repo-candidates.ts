import fs from 'node:fs';
import path from 'node:path';
import type { RepoCandidates, RepoTarget } from '@howlness/protocol';
import { parseRemote, repoTarget, repoTargetKey } from './repos.js';

interface RepoEntry {
  name: string;
  path: string | null;
  remote: string | null;
}

const clean = (cell: string) => cell.trim().replace(/^`|`$|^\*\*|\*\*$/g, '').trim();
const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map(clean);
const given = (value = '') => /^(?:n\/a|none|-)?$/i.test(value) ? null : value;
const linkUrl = (value: string) => /^\[[^\]]+\]\(([^)]+)\)$/.exec(value)?.[1] ?? value;

function parse(markdown: string): Map<string, RepoEntry> {
  const entries = new Map<string, RepoEntry>();
  const add = (name: string, local: string | null, remote: string | null) => {
    const key = name.toLowerCase();
    if (!given(name) || entries.has(key)) return;
    entries.set(key, { name, path: local, remote });
  };
  const lines = markdown.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (/^\s*\|/.test(line) && /^\s*\|?\s*:?-{3,}/.test(lines[index + 1] ?? '')) {
      const headers = cells(line).map((cell) => cell.toLowerCase());
      const nameAt = headers.findIndex((cell) => /\b(name|repo|repository)\b/.test(cell));
      const pathAt = headers.findIndex((cell) => /\b(path|local|folder|checkout)\b/.test(cell));
      const remoteAt = headers.findIndex((cell) => /\b(remote|url|github|origin|clone)\b/.test(cell));
      index += 2;
      for (; index < lines.length && /^\s*\|/.test(lines[index]!); index += 1) {
        if (nameAt < 0) continue;
        const row = cells(lines[index]!);
        const label = row[nameAt] ?? '';
        const impliedRemote = parseRemote(linkUrl(label));
        const name = impliedRemote?.repo ?? label;
        add(name, given(row[pathAt]), given(row[remoteAt]) ?? (impliedRemote ? linkUrl(label) : null));
      }
      index -= 1;
      continue;
    }
    const bullet = /^\s*[-*+]\s+(.+?)\s*(?::|\s[–—-])\s+(.+?)\s*$/.exec(line);
    if (!bullet) continue;
    const name = clean(bullet[1]!);
    if (!/^[\w.-]+(?:\/[\w.-]+){0,2}$/.test(name)) continue;
    const value = clean(bullet[2]!);
    if (parseRemote(linkUrl(value))) add(name, null, linkUrl(value));
    else if (/[\\/]/.test(value)) add(name, value, null);
  }
  return entries;
}

function read(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function readCatalog(root: string) {
  const shared = read(path.join(root, 'REPOS.md'));
  const local = read(path.join(root, 'REPOS.local.md'));
  const entries = parse(shared ?? '');
  for (const [key, entry] of parse(local ?? '')) {
    const base = entries.get(key);
    entries.set(key, { name: base?.name ?? entry.name, path: entry.path ?? base?.path ?? null, remote: entry.remote ?? base?.remote ?? null });
  }
  return { entries, missing: shared === null && local === null };
}

function resolve(root: string, entries: Iterable<RepoEntry>, note: string | null): RepoCandidates {
  const candidates: RepoCandidates['candidates'] = [];
  const unavailable: RepoCandidates['unavailable'] = [];
  const seen = new Set<string>();
  for (const { name, path: localPath, remote } of entries) {
    const dir = localPath ? path.resolve(root, localPath) : null;
    const origin = parseRemote(remote && linkUrl(remote));
    const target: RepoTarget | null = dir && fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()
      ? { kind: 'folder', path: dir }
      : origin && repoTarget({ kind: 'repo', ...origin });
    if (!target) {
      unavailable.push({ name, reason: dir ? 'Local folder not found; no usable remote' : 'No local folder or usable remote' });
      continue;
    }
    const key = repoTargetKey(target);
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ name, target });
  }
  return { candidates, unavailable, note };
}

/** Read only on request; detecting a target never registers it or picks it for a change. */
export function readRepoCandidates(root: string): RepoCandidates {
  const { entries, missing } = readCatalog(root);
  const note = missing ? 'No REPOS.md or REPOS.local.md found.'
    : entries.size === 0 ? 'No repositories found in REPOS.md or REPOS.local.md.' : null;
  return resolve(root, entries.values(), note);
}

function proposalRefs(markdown: string): Set<string> {
  const lines = markdown.replace(/<!--[\s\S]*?(?:-->|$)/g, '').split(/\r?\n/);
  const refs = new Set<string>();
  let level = 0;
  let repoColumn = -1;
  let fence: string | undefined;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence)) fence = undefined;
      continue;
    }
    if (marker) { fence = marker; continue; }
    const heading = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      if (level && heading[1]!.length <= level) break;
      if (/^affected repositories$/i.test(heading[2]!)) level = heading[1]!.length;
      repoColumn = -1;
      continue;
    }
    if (!level) continue;
    let value: string | undefined;
    if (/^\s*\|/.test(line)) {
      if (/^\s*\|?\s*:?-{3,}/.test(lines[index + 1] ?? '')) {
        repoColumn = cells(line).findIndex((cell) => /^(?:affected )?(?:repo(?:sitory)?|name)s?$/i.test(cell));
        index += 1;
        continue;
      }
      value = cells(line)[repoColumn];
    } else {
      repoColumn = -1;
      value = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line)?.[1]
        ?.replace(/^(?:\*\*)?(?:primary|also touches)(?:\*\*)?\s*:(?:\*\*)?\s*/i, '');
    }
    if (!value) continue;
    const first = /^(?:`([^`]+)`|\[[^\]]+\]\(([^)]+)\)|(\S+))/.exec(value.trim().replace(/^\*\*(.+?)\*\*/, '$1'));
    const ref = first?.[1] ?? first?.[2] ?? first?.[3];
    if (ref && given(ref) && (parseRemote(ref) || /^[\w.-]+(?:\/[\w.-]+)?$/.test(ref))) refs.add(ref);
  }
  return refs;
}

export function readProposalRepoCandidates(root: string, proposal: string | null): RepoCandidates {
  if (proposal === null) return resolve(root, [], 'No proposal.md found for this change.');
  const refs = proposalRefs(proposal);
  if (!refs.size) return resolve(root, [], 'No repositories listed under Affected Repositories in proposal.md.');
  const { entries } = readCatalog(root);
  const selected = new Set<RepoEntry>();
  const unmatched: RepoCandidates['unavailable'] = [];
  for (const ref of refs) {
    const origin = parseRemote(ref);
    const key = ref.toLowerCase();
    const matches = [...entries.values()].filter(({ name, remote }) => {
      const listed = parseRemote(remote && linkUrl(remote));
      if (origin) return listed?.host === origin.host && listed.repo.toLowerCase() === origin.repo.toLowerCase();
      if (ref.includes('/')) return listed?.repo.toLowerCase() === key;
      return [name, listed?.repo].some((value) => value?.split('/').at(-1)?.toLowerCase() === key);
    });
    const entry = (origin ? null : entries.get(key)) ?? (matches.length === 1 ? matches[0] : null)
      ?? (origin ? { name: origin.repo, path: null, remote: ref } : null);
    if (entry) selected.add(entry);
    else if (!unmatched.some(({ name }) => name.toLowerCase() === key)) {
      unmatched.push({ name: ref, reason: matches.length > 1 ? 'Multiple matches in the repo lists' : 'Not found in the repo lists; add it manually or use a remote URL in the proposal' });
    }
  }
  const result = resolve(root, selected, null);
  result.unavailable.push(...unmatched);
  return result;
}
