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

/** Read only on request; detecting a target never registers it or picks it for a change. */
export function readRepoCandidates(root: string): RepoCandidates {
  const shared = read(path.join(root, 'REPOS.md'));
  const local = read(path.join(root, 'REPOS.local.md'));
  const entries = parse(shared ?? '');
  for (const [key, entry] of parse(local ?? '')) {
    const base = entries.get(key);
    entries.set(key, { name: base?.name ?? entry.name, path: entry.path ?? base?.path ?? null, remote: entry.remote ?? base?.remote ?? null });
  }

  const candidates: RepoCandidates['candidates'] = [];
  const unavailable: RepoCandidates['unavailable'] = [];
  const seen = new Set<string>();
  for (const { name, path: localPath, remote } of entries.values()) {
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
  const note = shared === null && local === null ? 'No REPOS.md or REPOS.local.md found.'
    : entries.size === 0 ? 'No repositories found in REPOS.md or REPOS.local.md.' : null;
  return { candidates, unavailable, note };
}
