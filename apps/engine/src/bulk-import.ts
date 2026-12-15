import type { BulkInstallRequest, BulkInstallResult, BulkItem, BulkOutcome } from '@howlness/protocol';
import { AssetError, assertAssetName, slugify } from './assets.js';
import { installAgentContent } from './agents.js';
import { readFrontmatter, stringField } from './frontmatter.js';
import { installSkillBundle } from './skills.js';

const MAX_ITEMS = 200;
const MAX_ITEM_BYTES = 1_000_000;
const MAX_TOTAL_BYTES = 10_000_000;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function statusOf(error: unknown): 'conflict' | 'invalid' {
  return error instanceof AssetError && error.status === 409 ? 'conflict' : 'invalid';
}

/** A path from a folder pick or a zip, as forward slashes with no way out of the folder. */
function cleanPath(raw: string): string | null {
  const parts = raw.replace(/\\/g, '/').split('/').filter((part) => part && part !== '.');
  if (parts.length === 0 || parts.some((part) => part === '..' || /^[a-zA-Z]:$/.test(part))) return null;
  return parts.join('/');
}

function checkBatch(items: unknown): BulkItem[] {
  if (!Array.isArray(items) || items.length === 0) throw new AssetError('Choose at least one file.');
  if (items.length > MAX_ITEMS) throw new AssetError(`Too many files at once (${items.length}). The limit is ${MAX_ITEMS}.`);
  let total = 0;
  for (const item of items) {
    if (!item || typeof item.relPath !== 'string' || typeof item.content !== 'string') {
      throw new AssetError('Every file needs a path and its text.');
    }
    total += item.content.length;
    if (item.content.length > MAX_ITEM_BYTES) throw new AssetError(`${item.relPath} is larger than 1 MB.`);
  }
  if (total > MAX_TOTAL_BYTES) throw new AssetError('The files add up to more than 10 MB.');
  return items as BulkItem[];
}

/**
 * Install many skills at once. Files are grouped into skill folders by the
 * `SKILL.md` they sit beside or under, so a whole picked folder or an unzipped
 * archive works as well as a handful of loose `SKILL.md` files.
 */
export function bulkInstallSkills(input: BulkInstallRequest): BulkInstallResult {
  const items = checkBatch(input.items);
  const outcomes: BulkOutcome[] = [];
  const entries: Array<{ path: string; content: string }> = [];
  for (const item of items) {
    const cleaned = cleanPath(item.relPath);
    if (!cleaned) {
      outcomes.push({ name: item.relPath, status: 'invalid', error: 'The path leaves the upload folder.' });
      continue;
    }
    if (item.content.includes('\u0000')) {
      outcomes.push({ name: cleaned, status: 'invalid', error: 'Binary files are not supported.' });
      continue;
    }
    entries.push({ path: cleaned, content: item.content });
  }
  const isSkillFile = (entry: { path: string }) => /(^|\/)SKILL\.md$/i.test(entry.path);
  const roots = entries.filter(isSkillFile);
  const dirOf = (file: string) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '');
  // Loose SKILL.md files each stand alone; a folder owns everything beneath it, deepest folder first.
  const folderRoots = roots.map((entry) => dirOf(entry.path)).filter(Boolean).sort((a, b) => b.length - a.length);
  const groups = new Map<string, Array<{ path: string; content: string }>>();
  const skillFor = new Map<string, { path: string; content: string }>();
  for (const root of roots) {
    const dir = dirOf(root.path);
    const key = dir || `loose:${root.path}:${skillFor.size}`;
    groups.set(key, [{ path: 'SKILL.md', content: root.content }]);
    skillFor.set(key, root);
  }
  for (const entry of entries) {
    if (isSkillFile(entry)) continue;
    const owner = folderRoots.find((dir) => entry.path.startsWith(`${dir}/`));
    if (!owner) {
      outcomes.push({ name: entry.path, status: 'invalid', error: 'No SKILL.md in this folder. Skipped.' });
      continue;
    }
    groups.get(owner)!.push({ path: entry.path.slice(owner.length + 1), content: entry.content });
  }
  const seen = new Set<string>();
  for (const [key, files] of groups) {
    const root = skillFor.get(key)!;
    const folderName = dirOf(root.path).split('/').pop() ?? '';
    try {
      const front = readFrontmatter(root.content);
      const name = (stringField(front.data, 'name') ?? slugify(folderName)).trim();
      assertAssetName(name, 'Skill');
      const description = stringField(front.data, 'description');
      if (!description) throw new AssetError('A skill needs a description in its frontmatter.');
      if (seen.has(name)) throw new AssetError(`Two files in this upload define "${name}".`, 409);
      seen.add(name);
      const result = installSkillBundle({
        cwd: input.cwd ?? '',
        name,
        files,
        target: input.target,
        overwrite: input.overwrite,
        dryRun: input.dryRun,
      });
      outcomes.push({
        name,
        status: result.replaced ? 'replaced' : 'added',
        description,
        path: result.path,
        files: files.length,
      });
    } catch (error) {
      outcomes.push({ name: folderName || root.path, status: statusOf(error), error: messageOf(error) });
    }
  }
  if (roots.length === 0 && outcomes.length === 0) {
    outcomes.push({ name: 'upload', status: 'invalid', error: 'No SKILL.md found in the chosen files.' });
  }
  return { dryRun: input.dryRun === true, outcomes };
}

/** Install many agents at once: one `.md` / `.agent.md` file each. */
export function bulkInstallAgents(input: BulkInstallRequest): BulkInstallResult {
  const items = checkBatch(input.items);
  const outcomes: BulkOutcome[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const cleaned = cleanPath(item.relPath);
    const label = cleaned ?? item.relPath;
    if (!cleaned) {
      outcomes.push({ name: label, status: 'invalid', error: 'The path leaves the upload folder.' });
      continue;
    }
    if (!/\.md$/i.test(cleaned)) {
      outcomes.push({ name: label, status: 'invalid', error: 'Not a markdown persona (.agent.md) file. Skipped.' });
      continue;
    }
    try {
      const result = installAgentContent({
        cwd: input.cwd ?? '',
        content: item.content,
        target: input.target,
        overwrite: input.overwrite,
        dryRun: input.dryRun,
      });
      if (seen.has(result.id)) throw new AssetError(`Two files in this upload define "${result.id}".`, 409);
      seen.add(result.id);
      outcomes.push({
        name: result.id,
        status: result.replaced ? 'replaced' : 'added',
        description: result.description,
        path: result.path,
      });
    } catch (error) {
      outcomes.push({ name: label, status: statusOf(error), error: messageOf(error) });
    }
  }
  return { dryRun: input.dryRun === true, outcomes };
}
