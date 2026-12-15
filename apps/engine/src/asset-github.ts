import { AssetError, slugify } from './assets.js';
import { readFrontmatter, stringField } from './frontmatter.js';

/**
 * Install assets straight from GitHub. Only github.com and its raw/API hosts
 * are accepted, redirects are followed by hand so a link cannot bounce the
 * engine to another host, and every file is size-capped before it is written.
 */

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
const MAX_FILES = 80;
const GITHUB_HOSTS = new Set(['github.com', 'raw.githubusercontent.com', 'api.github.com']);

export interface GithubFile {
  /** POSIX path relative to the skill/agent root. */
  path: string;
  content: string;
}

export interface GithubAsset {
  kind: 'skill' | 'agent';
  name: string;
  description: string;
  files: GithubFile[];
  sourceUrl: string;
}

interface ParsedLink {
  owner: string;
  repo: string;
  ref: string;
  segments: string[];
  mode: 'file' | 'dir';
}

function assertHost(url: URL): void {
  if (!GITHUB_HOSTS.has(url.hostname.toLowerCase())) {
    throw new AssetError('Only links to github.com are allowed (or raw.githubusercontent.com for a raw file).');
  }
}

/** Parse the GitHub link shapes a user is likely to paste. */
export function parseGithubLink(input: string): ParsedLink {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new AssetError('Paste a full https://github.com/… link.');
  }
  if (url.protocol !== 'https:') throw new AssetError('Only https:// links are allowed.');
  assertHost(url);
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

  if (url.hostname === 'raw.githubusercontent.com') {
    if (parts.length < 4) throw new AssetError('A raw GitHub link needs owner, repo, branch and a file path.');
    return {
      owner: parts[0]!,
      repo: parts[1]!,
      ref: parts[2]!,
      segments: parts.slice(3),
      mode: 'file',
    };
  }

  if (url.hostname === 'api.github.com') {
    if (parts[0] !== 'repos' || parts.length < 3) throw new AssetError('Paste a github.com file or folder link.');
    return {
      owner: parts[1]!,
      repo: parts[2]!,
      ref: url.searchParams.get('ref') ?? 'HEAD',
      segments: parts.slice(3),
      mode: 'file',
    };
  }

  if (parts.length < 4) {
    throw new AssetError('Paste a direct link to a file (github.com/owner/repo/blob/…) or a skill folder (…/tree/…).');
  }
  const [owner, repo, kind, ...rest] = parts;
  if (!owner || !repo) throw new AssetError('The GitHub link is missing its owner or repository.');
  if (kind === 'blob' || kind === 'raw') {
    if (rest.length < 2) throw new AssetError('The GitHub link is missing the branch or file path.');
    return { owner, repo, ref: rest[0]!, segments: rest.slice(1), mode: 'file' };
  }
  if (kind === 'tree') {
    if (rest.length < 2) throw new AssetError('A folder link needs a branch and a folder path.');
    return { owner, repo, ref: rest[0]!, segments: rest.slice(1), mode: 'dir' };
  }
  throw new AssetError('Only a file (blob), a raw file or a skill folder (tree) can be installed.');
}

function rawUrl(link: ParsedLink): string {
  const encoded = link.segments.map((segment) => encodeURIComponent(segment)).join('/');
  return `https://raw.githubusercontent.com/${link.owner}/${link.repo}/${encodeURIComponent(link.ref)}/${encoded}`;
}

async function githubFetch(url: string, accept = 'text/plain'): Promise<Response> {
  let current = new URL(url);
  for (let hop = 0; hop < 6; hop += 1) {
    assertHost(current);
    const response = await fetch(current, {
      redirect: 'manual',
      headers: { accept, 'user-agent': 'howlness' },
      signal: AbortSignal.timeout(20_000),
    }).catch((error) => {
      throw new AssetError(`Could not reach GitHub: ${error instanceof Error ? error.message : String(error)}`, 502);
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new AssetError('GitHub redirected the link without a destination.', 502);
      current = new URL(location, current);
      continue;
    }
    return response;
  }
  throw new AssetError('The GitHub link redirected too many times.', 502);
}

async function readText(url: string, label: string): Promise<string> {
  const response = await githubFetch(url);
  if (!response.ok) {
    if (response.status === 404) throw new AssetError(`GitHub did not find ${label}. Check the link and the branch.`, 404);
    if (response.status === 403 || response.status === 429) {
      throw new AssetError('GitHub is rate-limiting this machine. Wait a minute and try again.', 429);
    }
    throw new AssetError(`GitHub returned ${response.status} for ${label}.`, 502);
  }
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > MAX_FILE_BYTES) throw new AssetError(`${label} is larger than 2 MB.`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > MAX_FILE_BYTES) throw new AssetError(`${label} is larger than 2 MB.`);
  if (buffer.includes(0)) throw new AssetError(`${label} is a binary file, not Markdown or text.`);
  return buffer.toString('utf8');
}

interface ContentsEntry {
  type: string;
  name: string;
  path: string;
  size?: number;
  download_url?: string | null;
}

async function listFolder(link: ParsedLink): Promise<ContentsEntry[]> {
  const folder = link.segments.map((segment) => encodeURIComponent(segment)).join('/');
  const url = `https://api.github.com/repos/${link.owner}/${link.repo}/contents/${folder}?ref=${encodeURIComponent(link.ref)}`;
  const response = await githubFetch(url, 'application/vnd.github+json');
  if (!response.ok) {
    if (response.status === 404) throw new AssetError('GitHub did not find that folder. Check the link and the branch.', 404);
    if (response.status === 403 || response.status === 429) {
      throw new AssetError('GitHub is rate-limiting this machine. Wait a minute and try again.', 429);
    }
    throw new AssetError(`GitHub returned ${response.status} for that folder.`, 502);
  }
  const data = await response.json();
  if (!Array.isArray(data)) throw new AssetError('That GitHub link is a file, not a folder.');
  return data as ContentsEntry[];
}

function safeRelativePath(value: string): string {
  const normal = value.replace(/\\/g, '/');
  const parts = normal.split('/').filter((part) => part && part !== '.');
  if (parts.some((part) => part === '..')) throw new AssetError('The GitHub folder contains an unsafe path.');
  return parts.join('/');
}

async function downloadFolder(link: ParsedLink): Promise<{ files: GithubFile[]; root: string }> {
  const files: GithubFile[] = [];
  let total = 0;
  const rootPath = link.segments.join('/');
  const relativeOf = (entry: ContentsEntry): string => {
    const full = entry.path.replace(/\\/g, '/');
    const prefix = rootPath ? `${rootPath}/` : '';
    return safeRelativePath(full.startsWith(prefix) ? full.slice(prefix.length) : full.split('/').pop() ?? '');
  };
  const walk = async (entries: ContentsEntry[]): Promise<void> => {
    for (const entry of entries) {
      const relative = relativeOf(entry);
      if (!relative) continue;
      if (entry.type === 'dir') {
        if (relative.split('/').includes('node_modules') || relative.split('/').includes('.git')) continue;
        const nested = await listFolder({ ...link, segments: [...link.segments, relative] });
        await walk(nested);
        continue;
      }
      if (entry.type !== 'file' || !entry.download_url) continue;
      if (files.length >= MAX_FILES) throw new AssetError(`That folder has more than ${MAX_FILES} files.`);
      if ((entry.size ?? 0) > MAX_FILE_BYTES) throw new AssetError(`${entry.path} is larger than 2 MB.`);
      const content = await readText(entry.download_url, entry.path);
      total += Buffer.byteLength(content);
      if (total > MAX_TOTAL_BYTES) throw new AssetError('That folder is larger than 8 MB.');
      files.push({ path: relative, content });
    }
  };
  const entries = await listFolder(link);
  await walk(entries);
  return { files, root: link.segments[link.segments.length - 1] ?? '' };
}

function requireSkillName(files: GithubFile[], fallback: string): { name: string; description: string } {
  const skillFile = files.find((file) => file.path === 'SKILL.md') ?? files.find((file) => /(^|\/)SKILL\.md$/.test(file.path));
  if (!skillFile) throw new AssetError('A skill folder must contain a SKILL.md file.');
  if (skillFile.path !== 'SKILL.md') {
    // Keep the SKILL.md at the root of the installed skill.
    skillFile.path = 'SKILL.md';
  }
  const front = readFrontmatter(skillFile.content);
  const name = stringField(front.data, 'name') ?? slugify(fallback);
  const description = stringField(front.data, 'description') ?? '';
  if (!name) throw new AssetError('The SKILL.md has no name. Add `name` to its frontmatter.');
  if (!description) throw new AssetError('The SKILL.md has no description. Add `description` to its frontmatter so agents know when to load it.');
  return { name, description };
}

function requireAgentName(files: GithubFile[], fallback: string): { name: string; description: string } {
  const file = files[0];
  if (!file) throw new AssetError('The GitHub link did not return a file.');
  const front = readFrontmatter(file.content);
  const name = stringField(front.data, 'name') ?? slugify(fallback);
  const description = stringField(front.data, 'description') ?? '';
  if (!name) throw new AssetError('The persona file has no name. Add `name` to its frontmatter.');
  if (!description) throw new AssetError('The persona file has no description. Add `description` to its frontmatter.');
  return { name, description };
}

export async function fetchGithubSkill(input: string): Promise<GithubAsset> {
  const link = parseGithubLink(input);
  if (link.mode === 'dir') {
    const { files, root } = await downloadFolder(link);
    const { name, description } = requireSkillName(files, root);
    return { kind: 'skill', name, description, files, sourceUrl: input.trim() };
  }
  const file = link.segments[link.segments.length - 1] ?? '';
  if (file !== 'SKILL.md' && !file.toLowerCase().endsWith('.md')) {
    throw new AssetError('A skill link must point at a SKILL.md file or a skill folder.');
  }
  const content = await readText(rawUrl(link), file);
  const files = [{ path: 'SKILL.md', content }];
  const parent = link.segments[link.segments.length - 2] ?? 'skill';
  const { name, description } = requireSkillName(files, parent);
  return { kind: 'skill', name, description, files, sourceUrl: input.trim() };
}

export async function fetchGithubAgent(input: string): Promise<GithubAsset> {
  const link = parseGithubLink(input);
  if (link.mode === 'dir') throw new AssetError('A persona link must point at the .agent.md file itself.');
  const file = link.segments[link.segments.length - 1] ?? '';
  if (!/\.(agent\.)?md$/i.test(file)) throw new AssetError('A persona link must point at an .agent.md or .md file.');
  const content = await readText(rawUrl(link), file);
  const files = [{ path: file, content }];
  const { name, description } = requireAgentName(files, file.replace(/\.agent\.md$/i, '').replace(/\.md$/i, ''));
  return { kind: 'agent', name, description, files, sourceUrl: input.trim() };
}
