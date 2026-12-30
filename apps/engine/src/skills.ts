import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AssetContent, AssetInstallResult, AssetOrigin, ResourceEditState, SkillInfo } from '@howlness/protocol';
import { AssetError, assertAssetName } from './assets.js';
import { BUILTIN_SKILLS, BUILTIN_SKILL_NAMES, OPT_IN_SKILL_NAMES } from './builtin.js';
import { readFrontmatter, stringField, writeFrontmatter } from './frontmatter.js';
import { fetchGithubSkill } from './asset-github.js';
import { findRoot } from './features/openspec/detect.js';
import { resourceOn, scopeCopilotOff, skillPersistent } from './capability-scope.js';
import { copilotSkillRoot } from './copilot/resources.js';
import { userResourcePath } from './home.js';
import { paths } from './paths.js';
import { forget } from './resource-state.js';
import { fileEditState, overrideReverted, overrideSaved, overrideState, restoreTrackedFile, revertTrackedFile, takeDiscarded, writeTrackedFile } from './resource-edits.js';

interface SkillRoot {
  origin: AssetOrigin;
  dir: string;
  label: string;
}

const MAX_SCAN_DEPTH = 4;
const CACHE_TTL_MS = 1200;
/**
 * The skill inventory per folder and scope. One entry was enough while sessions shared a checkout, but every worktree
 * session has its own folder and `/api/skills` asks once with `?cwd=` and once with `?cwd=&scopeId=` per open: each
 * call was a full scan (all roots, ~80 ms) because the other folder had just overwritten the single entry. A bounded
 * map keeps every folder's answer for the TTL, like the agent inventory (`agentCaches` in agents.ts).
 */
const skillCaches = new Map<string, { at: number; skills: SkillInfo[] }>();
let builtinsReadyFor: string | null = null;

export function invalidateSkills(): void {
  skillCaches.clear();
}

function isDirectory(value: string): boolean {
  try {
    return fs.statSync(value).isDirectory();
  } catch {
    return false;
  }
}

function projectSkillRoots(cwd: string): SkillRoot[] {
  if (!cwd) return [];
  return [
    { origin: 'project', dir: path.join(cwd, '.github', 'skills'), label: '.github/skills' },
    { origin: 'project', dir: path.join(cwd, '.claude', 'skills'), label: '.claude/skills' },
    { origin: 'project', dir: path.join(cwd, '.agents', 'skills'), label: '.agents/skills' },
    { origin: 'project', dir: path.join(cwd, '.pi', 'skills'), label: '.pi/skills' },
  ];
}

export function userSkillRoot(): SkillRoot {
  return { origin: 'user', dir: userResourcePath('skills'), label: 'Your library' };
}

/** Personal skill folders that the Agent Skills spec and the Copilot CLI already use. */
function sharedUserSkillRoots(): SkillRoot[] {
  return [
    { origin: 'user', dir: path.join(os.homedir(), '.agents', 'skills'), label: '~/.agents/skills' },
    { origin: 'copilot', dir: copilotSkillRoot(), label: '~/.copilot/skills' },
  ];
}

export function builtinSkillRoot(): SkillRoot {
  return { origin: 'builtin', dir: path.join(paths.root(), '.builtin', 'skills'), label: 'Howlness' };
}

function readSkillFile(file: string, origin: AssetOrigin, label: string, fallbackName: string): SkillInfo | null {
  let raw = '';
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const front = readFrontmatter(raw);
  const name = (stringField(front.data, 'name') ?? fallbackName).trim();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return null;
  return {
    name,
    description: stringField(front.data, 'description') ?? '',
    source: label,
    path: file,
    origin,
    editable: true,
  };
}

/** Find every SKILL.md under a root, up to a shallow depth. */
function findSkillFiles(dir: string, depth = 0): string[] {
  if (depth > MAX_SCAN_DEPTH || !isDirectory(dir)) return [];
  const direct = path.join(dir, 'SKILL.md');
  if (fs.existsSync(direct)) return [direct];
  const found: string[] = [];
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name.startsWith('.')) continue;
    found.push(...findSkillFiles(path.join(dir, entry.name), depth + 1));
  }
  return found;
}

function writeBuiltinFiles(dir: string, files: Readonly<Record<string, string>>, overwrite = true): void {
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(dir, relative);
    if (fs.existsSync(file) && (!overwrite || fs.readFileSync(file, 'utf8') === content)) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, 'utf8');
  }
}

function copyBuiltinCompanions(name: string, dir: string): void {
  const files = BUILTIN_SKILLS.find((skill) => skill.name === name)?.files;
  if (files) writeBuiltinFiles(dir, files, false);
}

export function ensureBuiltinSkills(): void {
  const root = builtinSkillRoot().dir;
  if (builtinsReadyFor === root) return;
  fs.mkdirSync(root, { recursive: true });
  const keep = new Set<string>();
  for (const skill of BUILTIN_SKILLS) {
    keep.add(skill.name);
    const dir = path.join(root, skill.name);
    const content = writeFrontmatter({ name: skill.name, description: skill.description }, skill.content);
    writeBuiltinFiles(dir, { ...skill.files, 'SKILL.md': content });
  }
  // Drop embedded skills that this version no longer ships.
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory() && !keep.has(entry.name)) fs.rmSync(path.join(root, entry.name), { recursive: true, force: true });
  }
  builtinsReadyFor = root;
}

/** The effective skill inventory: project wins over user, user wins over howlness. `scopeId` adds that workspace's
 * overrides on top of Configure, so two workspaces with the same folder can see different lists. */
export function listSkills(cwd: string, scopeId?: string | null): SkillInfo[] {
  const scope = scopeId ?? '';
  const cacheKey = `${cwd}\u0000${scope}`;
  const now = Date.now();
  const cached = skillCaches.get(cacheKey);
  if (cached && now - cached.at < CACHE_TTL_MS) return cached.skills;
  // Folders come and go with worktrees: drop the entries nothing asks for any more instead of growing forever.
  for (const [key, entry] of skillCaches) if (now - entry.at >= CACHE_TTL_MS) skillCaches.delete(key);
  ensureBuiltinSkills();
  const roots = [...projectSkillRoots(cwd), userSkillRoot(), ...sharedUserSkillRoots(), builtinSkillRoot()];
  const skills: SkillInfo[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    for (const file of findSkillFiles(root.dir)) {
      const fallback = path.basename(path.dirname(file));
      const skill = readSkillFile(file, root.origin, root.label, fallback);
      if (!skill || seen.has(skill.name)) continue;
      seen.add(skill.name);
      const builtin = skill.origin === 'builtin' ? BUILTIN_SKILLS.find((entry) => entry.name === skill.name) : undefined;
      const defaultOn = builtin?.defaultFor === 'openspec-store' && Boolean(cwd && findRoot(cwd)?.storeId);
      if (!resourceOn('skill', skill.origin, skill.name, scopeId, defaultOn)) skill.disabled = true;
      if (skillPersistent(skill.origin, skill.name, scopeId)) skill.persistent = true;
      if (skill.origin === 'builtin' && OPT_IN_SKILL_NAMES.has(skill.name)) skill.optIn = true;
      skills.push(skill);
    }
  }
  const userRoot = path.resolve(userSkillRoot().dir);
  for (const skill of skills) {
    const managed = skill.origin === 'user' && path.resolve(skill.path).startsWith(`${userRoot}${path.sep}`);
    if (managed && BUILTIN_SKILL_NAMES.has(skill.name)) skill.overridesBuiltin = true;
    const edit = skillEditState(skill);
    if (edit) skill.edit = edit;
  }
  const sorted = skills.sort((a, b) => a.name.localeCompare(b.name));
  skillCaches.set(cacheKey, { at: now, skills: sorted });
  return sorted;
}

interface CliSkillEntry {
  name: string;
  detail: string | null;
  group: string;
  enabled: boolean;
}

/**
 * The file-backed skills the Copilot CLI itself listed last (plugins, personal): the only way a skill of the CLI becomes
 * persistent (ADR-0100). The paths come from `copilot skill list`, never from a request, and a skill the CLI ships
 * inside its own package (`builtin`) is not kept.
 */
let cliSkillEntries: CliSkillEntry[] | null = null;

export function rememberCliSkills(rows: Array<CliSkillEntry & { source: string }>): void {
  cliSkillEntries = rows.filter((row) => row.source !== 'builtin' && row.detail).map(({ name, detail, group, enabled }) => ({ name, detail, group, enabled }));
  skillCaches.clear();
}

/** Whether the Copilot CLI's list has been read since this engine started. */
export const cliSkillsKnown = (): boolean => cliSkillEntries !== null;

/** The SKILL.md of a CLI row: its folder or the file itself, and only a file that really is one. */
function cliSkillFile(detail: string): string | null {
  const file = path.basename(detail).toLowerCase() === 'skill.md' ? detail : path.join(detail, 'SKILL.md');
  return path.basename(file) === 'SKILL.md' && fs.existsSync(file) ? file : null;
}

/**
 * The CLI's file-backed skills howlness does not scan itself, as skills it can read, pin and restore. Switched off when
 * the CLI has it off or this workspace does. A file whose own name differs from the CLI's row is not trusted.
 */
export function cliSkills(scopeId?: string | null, listed: ReadonlySet<string> = new Set()): SkillInfo[] {
  const off = new Set(scopeCopilotOff('skill', scopeId).map((name) => name.toLowerCase()));
  const out: SkillInfo[] = [];
  for (const entry of cliSkillEntries ?? []) {
    if (listed.has(entry.name)) continue;
    const file = entry.detail ? cliSkillFile(entry.detail) : null;
    const skill = file ? readSkillFile(file, 'copilot', entry.group, entry.name) : null;
    if (!skill || skill.name !== entry.name) continue;
    skill.editable = false;
    if (!entry.enabled || off.has(entry.name.toLowerCase())) skill.disabled = true;
    if (skillPersistent('copilot', skill.name, scopeId)) skill.persistent = true;
    out.push(skill);
  }
  return out;
}

/** Every skill a session can read or pin: what howlness lists, plus the Copilot CLI's own file-backed ones. */
export function allSkills(cwd: string, scopeId?: string | null): SkillInfo[] {
  const own = listSkills(cwd, scopeId);
  return [...own, ...cliSkills(scopeId, new Set(own.map((skill) => skill.name)))];
}

/** Kept for callers that only need names and descriptions (session digest, tools). */
export function scanSkills(cwd: string, scopeId?: string | null): SkillInfo[] {
  return listSkills(cwd, scopeId);
}

/** One `<skill>` block, the way PI itself builds it for `/skill:name`; null when the file is gone. */
function skillBlock(skill: SkillInfo, attributes = ''): string | null {
  try {
    const { body } = readFrontmatter(fs.readFileSync(skill.path, 'utf8'));
    return `<skill name="${skill.name}" location="${skill.path}"${attributes}>\n`
      + `References are relative to ${path.dirname(skill.path)}.\n\n${body.trim()}\n</skill>`;
  } catch {
    // A skill that disappeared between the picker and this turn is skipped.
    return null;
  }
}

/**
 * The `<skill>` blocks PI itself would build for `/skill:name`, for a session
 * that forced one or more skills in the picker. Built here instead of prefixing
 * `/skill:name` because PI only expands one command when the text starts with
 * it, and our prompt has more than that.
 */
export function forceSkillPrompt(cwd: string, names: string[], scopeId?: string | null): string {
  if (names.length === 0) return '';
  const available = allSkills(cwd, scopeId);
  const blocks: string[] = [];
  for (const name of names) {
    const skill = available.find((entry) => entry.name === name);
    if (!skill || skill.disabled) continue;
    const block = skillBlock(skill);
    if (block) blocks.push(block);
  }
  return blocks.join('\n\n');
}

/**
 * The skills a session keeps word for word across compactions and fresh context (ADR-0097): the ones the agent pinned
 * with `pin_skill`, plus the ones it has read that the user marked persistent (Configure, or this workspace), minus the
 * ones it unpinned and the ones every prompt already carries (`picked`, see forceSkillPrompt).
 */
export function persistentSkillNames(
  cwd: string,
  scopeId: string | null | undefined,
  session: { pinned?: string[]; unpinned?: string[]; uses?: Array<{ name: string }>; picked?: string[] },
): string[] {
  const available = allSkills(cwd, scopeId);
  const picked = new Set(session.picked ?? []);
  const unpinned = new Set(session.unpinned ?? []);
  const names = new Set(session.pinned ?? []);
  for (const use of session.uses ?? []) {
    if (!unpinned.has(use.name) && available.find((skill) => skill.name === use.name)?.persistent) names.add(use.name);
  }
  return [...names].filter((name) => !picked.has(name) && available.some((skill) => skill.name === name && !skill.disabled));
}

/**
 * The persistent skills of a session as one block for its next prompt: their full instructions, unchanged, so a
 * compaction or a fresh context never costs the agent a rule it was following. Empty when there are none.
 */
export function persistentSkillPrompt(cwd: string, names: string[], scopeId?: string | null): string {
  const available = allSkills(cwd, scopeId);
  const blocks = names.flatMap((name) => {
    const skill = available.find((entry) => entry.name === name);
    const block = skill && !skill.disabled ? skillBlock(skill, ' persistent="true"') : null;
    return block ? [block] : [];
  });
  if (blocks.length === 0) return '';
  return `<persistent_skills>\nThese skills were loaded earlier in this session and are marked persistent. The conversation was compacted or started afresh, so their instructions are repeated here word for word. Keep following them.\n\n${blocks.join('\n\n')}\n</persistent_skills>`;
}

/** What skills read earlier may add to a fresh context: about 6,000 tokens, a few times the size of a usual skill. */
export const RESTORED_SKILLS_MAX = 24_000;

/**
 * Skills the agent read in this session that come back by themselves after a compaction or on a fresh context, so that
 * a rule is not lost because nobody marked it persistent. Latest first, as many as fit; the recap names the others.
 */
export function recentSkillNames(cwd: string, scopeId: string | null | undefined, uses: Array<{ name: string; how?: string }> | undefined, exclude: string[]): string[] {
  const available = allSkills(cwd, scopeId);
  const skip = new Set(exclude);
  const names: string[] = [];
  let left = RESTORED_SKILLS_MAX;
  for (const use of [...(uses ?? [])].reverse()) {
    if (use.how === 'picked' || skip.has(use.name)) continue;
    skip.add(use.name);
    const skill = available.find((entry) => entry.name === use.name);
    const size = skill && !skill.disabled ? skillBlock(skill)?.length ?? 0 : 0;
    if (!size || size > left) continue;
    left -= size;
    names.push(use.name);
  }
  return names;
}

export function restoredSkillPrompt(cwd: string, names: string[], scopeId?: string | null): string {
  const blocks = forceSkillPrompt(cwd, names, scopeId);
  if (!blocks) return '';
  return `<restored_skills>\nYou loaded these skills earlier in this session. The conversation was compacted or started afresh, so their instructions are repeated here word for word. Follow each one where it applies to the work at hand; there is no need to load them again.\n\n${blocks}\n</restored_skills>`;
}

/** A short hash of each usable skill's text, to know whether the model already has this version of it. */
export function skillHashes(cwd: string, names: string[], scopeId?: string | null): Record<string, string> {
  return Object.fromEntries(names.flatMap((name) => {
    const block = forceSkillPrompt(cwd, [name], scopeId);
    return block ? [[name, createHash('sha1').update(block).digest('hex').slice(0, 12)]] : [];
  }));
}

/**
 * The skill an agent opened, when one of its tool calls reads a `SKILL.md` or loads it by name (the Copilot CLI's own
 * `skill` tool). PI lists its skills in the prompt and expects the agent to read the file, so a read is the moment a
 * skill is actually used (a picked skill is given to the model by howlness).
 */
export function skillRead(cwd: string, toolName: string, args: unknown): { name: string; path: string } | null {
  const input = args as { path?: unknown; file_path?: unknown; skill?: unknown; name?: unknown } | null;
  if (toolName === 'skill') {
    const wanted = typeof input?.skill === 'string' ? input.skill.trim() : typeof input?.name === 'string' ? input.name.trim() : '';
    const known = wanted ? allSkills(cwd).find((skill) => skill.name === wanted) : undefined;
    return known ? { name: known.name, path: known.path } : null;
  }
  if (toolName !== 'read' && toolName !== 'cat' && toolName !== 'view') return null;
  const raw = typeof input?.path === 'string' ? input.path.trim() : typeof input?.file_path === 'string' ? input.file_path.trim() : '';
  if (!raw || !/(^|[\\/])SKILL\.md$/i.test(raw)) return null;
  const file = path.resolve(cwd, raw);
  let name = path.basename(path.dirname(file));
  try {
    const known = allSkills(cwd).find((skill) => path.resolve(skill.path) === file);
    if (known) name = known.name;
  } catch {
    // The folder can be gone: the directory name is still the best name we have.
  }
  return { name, path: file };
}

/** Directories handed to PI's resource loader, in precedence order. */
export function skillPaths(cwd: string): string[] {
  ensureBuiltinSkills();
  const roots = [...projectSkillRoots(cwd), userSkillRoot(), ...sharedUserSkillRoots(), builtinSkillRoot()];
  const found: string[] = [];
  for (const root of roots) {
    if (!isDirectory(root.dir)) continue;
    if (!found.includes(root.dir)) found.push(root.dir);
  }
  return found;
}

/**
 * Files of the skills switched off in Configure. PI loads whole folders, so its
 * resource loader drops these afterwards (`skillsOverride`) instead of us
 * rebuilding folders per session.
 */
export function disabledSkillFiles(cwd: string, scopeId?: string | null): Set<string> {
  const files = new Set<string>();
  for (const skill of listSkills(cwd, scopeId)) {
    if (skill.disabled) files.add(path.resolve(skill.path));
  }
  return files;
}

/** A howlness skill the user changed (their copy) or a Copilot skill file changed in place. */
function skillEditState(skill: SkillInfo): ResourceEditState | undefined {
  if (skill.overridesBuiltin) return overrideState(builtinSkillKey(skill.name), true);
  if (skill.origin === 'builtin') return overrideState(builtinSkillKey(skill.name), false);
  if (skill.origin === 'copilot') return fileEditState(skill.path);
  return undefined;
}

const builtinSkillKey = (name: string) => `builtin-skill:${name}`;

function findSkill(cwd: string, name: string): SkillInfo {
  const skill = listSkills(cwd).find((entry) => entry.name === name);
  if (!skill) throw new AssetError(`No skill named "${name}" is available here.`, 404);
  return skill;
}

export function readSkill(cwd: string, name: string): AssetContent {
  const skill = findSkill(cwd, name);
  let content = '';
  try {
    content = fs.readFileSync(skill.path, 'utf8');
  } catch {
    throw new AssetError(`Could not read ${skill.name}.`, 500);
  }
  return {
    kind: 'skill',
    name: skill.name,
    origin: skill.origin,
    path: skill.path,
    content,
    editable: true,
    overridesBuiltin: skill.overridesBuiltin,
    ...(skill.edit ? { edit: skill.edit } : {}),
  };
}

function isUnder(root: string, file: string): boolean {
  const resolvedRoot = path.resolve(root);
  const resolvedFile = path.resolve(file);
  return resolvedFile === resolvedRoot || resolvedFile.startsWith(`${resolvedRoot}${path.sep}`);
}

function isManagedUserSkill(file: string): boolean {
  return isUnder(userSkillRoot().dir, file);
}

function skillDestination(cwd: string, target: 'user' | 'project', name: string): { root: string; origin: AssetOrigin } {
  if (target === 'project') {
    if (!cwd) throw new AssetError('Choose a folder before installing into it.');
    return { root: path.join(cwd, '.github', 'skills'), origin: 'project' };
  }
  return { root: userSkillRoot().dir, origin: 'user' };
}

function assertInside(root: string, file: string): void {
  const resolvedRoot = path.resolve(root);
  const resolvedFile = path.resolve(file);
  if (resolvedFile !== resolvedRoot && !resolvedFile.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new AssetError('The asset contains an unsafe file path.');
  }
}

export function saveSkill(input: {
  cwd: string;
  name?: string;
  content: string;
  target?: 'user' | 'project';
  overwrite?: boolean;
}): AssetContent {
  const front = readFrontmatter(input.content);
  const name = (stringField(front.data, 'name') ?? input.name ?? '').trim();
  assertAssetName(name, 'Skill');
  if (!stringField(front.data, 'description')) throw new AssetError('A skill needs a description in its frontmatter.');
  if (input.name && input.name !== name) throw new AssetError('The skill name cannot change while editing. Create a new skill instead.');
  const target = input.target ?? 'user';
  let dir = '';
  if (target === 'project') {
    if (!input.cwd) throw new AssetError('Choose a folder before saving into it.');
    // Edit a folder skill where it already lives (.github, .claude, .agents or .pi).
    const existing = input.name ? listSkills(input.cwd).find((entry) => entry.name === name) : undefined;
    dir = existing && existing.origin === 'project'
      ? path.dirname(existing.path)
      : path.join(input.cwd, '.github', 'skills', name);
  } else {
    // Editing a skill that already lives in a shared personal folder writes it
    // back there; everything else (including a builtin copy) goes to our library.
    const existing = input.name ? listSkills(input.cwd).find((entry) => entry.name === name) : undefined;
    const shared = existing && (existing.origin === 'user' || existing.origin === 'copilot') && !isManagedUserSkill(existing.path);
    dir = shared ? path.dirname(existing.path) : path.join(userSkillRoot().dir, name);
  }
  const file = path.join(dir, 'SKILL.md');
  const existed = fs.existsSync(file);
  if (existed && input.overwrite !== true && input.name === undefined) {
    throw new AssetError(`A skill named "${name}" already exists.`, 409);
  }
  const text = input.content.endsWith('\n') ? input.content : `${input.content}\n`;
  if (target === 'user' && BUILTIN_SKILL_NAMES.has(name) && isManagedUserSkill(file)) copyBuiltinCompanions(name, dir);
  if (target === 'user' && isUnder(copilotSkillRoot(), file)) {
    writeTrackedFile(file, text);
  } else {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, text, 'utf8');
  }
  if (target === 'user' && BUILTIN_SKILL_NAMES.has(name) && isManagedUserSkill(file)) overrideSaved(builtinSkillKey(name));
  invalidateSkills();
  return readSkill(input.cwd, name);
}

export function newSkill(input: { cwd: string; content: string; target?: 'user' | 'project' }): AssetContent {
  return saveSkill(input);
}

export function deleteSkill(cwd: string, name: string, target?: 'user' | 'project'): void {
  const skill = findSkill(cwd, name);
  if (skill.origin === 'builtin') throw new AssetError('Howlness skills cannot be deleted. Revert an edit instead.');
  const dir = path.dirname(skill.path);
  const allowed = skill.origin === 'project'
    ? projectSkillRoots(cwd).map((root) => root.dir)
    : [userSkillRoot().dir, ...sharedUserSkillRoots().map((root) => root.dir)];
  if (!allowed.some((root) => isUnder(root, dir))) throw new AssetError('That skill is outside the library folders.');
  fs.rmSync(dir, { recursive: true, force: true });
  forget('skill', skill.origin, skill.name);
  invalidateSkills();
}

/**
 * Back to the original: the howlness version of a skill the user copied, or a Copilot skill's text before howlness
 * changed it. The user's text is kept for `restoreSkill` until they save again.
 */
export function revertSkill(name: string, cwd = ''): boolean {
  const dir = path.join(userSkillRoot().dir, name);
  if (BUILTIN_SKILL_NAMES.has(name) && fs.existsSync(dir)) {
    try {
      overrideReverted(builtinSkillKey(name), fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'));
    } catch {
      // A copy without a SKILL.md has nothing to restore.
    }
    fs.rmSync(dir, { recursive: true, force: true });
    invalidateSkills();
    return true;
  }
  const skill = listSkills(cwd).find((entry) => entry.name === name);
  if (skill?.origin !== 'copilot' || !revertTrackedFile(skill.path)) return false;
  invalidateSkills();
  return true;
}

/** Write back the edit `revertSkill` kept. */
export function restoreSkill(name: string, cwd = ''): boolean {
  const text = BUILTIN_SKILL_NAMES.has(name) ? takeDiscarded(builtinSkillKey(name)) : undefined;
  if (text !== undefined) {
    const file = path.join(userSkillRoot().dir, name, 'SKILL.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    copyBuiltinCompanions(name, path.dirname(file));
    fs.writeFileSync(file, text, 'utf8');
    invalidateSkills();
    return true;
  }
  const skill = listSkills(cwd).find((entry) => entry.name === name);
  if (skill?.origin !== 'copilot' || !restoreTrackedFile(skill.path)) return false;
  invalidateSkills();
  return true;
}

function writeSkillFiles(root: string, name: string, files: Array<{ path: string; content: string }>): string {
  const dir = path.join(root, name);
  for (const file of files) {
    const target = path.join(dir, file.path);
    assertInside(dir, target);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.content, 'utf8');
  }
  return path.join(dir, 'SKILL.md');
}

/**
 * Write a skill folder from uploaded files (paths relative to the skill folder).
 * With `dryRun` it only reports whether the skill exists. Used by the bulk upload.
 */
export function installSkillBundle(input: {
  cwd: string;
  name: string;
  files: Array<{ path: string; content: string }>;
  target?: 'user' | 'project';
  overwrite?: boolean;
  dryRun?: boolean;
}): { path: string; replaced: boolean } {
  assertAssetName(input.name, 'Skill');
  const { root } = skillDestination(input.cwd, input.target ?? 'user', input.name);
  const dir = path.join(root, input.name);
  const replaced = fs.existsSync(dir);
  if (replaced && input.overwrite !== true) {
    throw new AssetError(`A skill named "${input.name}" already exists.`, 409);
  }
  if (input.dryRun) return { path: path.join(dir, 'SKILL.md'), replaced };
  if (replaced) fs.rmSync(dir, { recursive: true, force: true });
  const file = writeSkillFiles(root, input.name, input.files);
  invalidateSkills();
  return { path: file, replaced };
}

export async function installSkillFromGithub(input: {
  cwd: string;
  url: string;
  target?: 'user' | 'project';
  overwrite?: boolean;
}): Promise<AssetInstallResult> {
  const asset = await fetchGithubSkill(input.url);
  assertAssetName(asset.name, 'Skill');
  const target = input.target ?? 'user';
  const { root, origin } = skillDestination(input.cwd, target, asset.name);
  const dir = path.join(root, asset.name);
  const replaced = fs.existsSync(dir);
  if (replaced && input.overwrite !== true) {
    throw new AssetError(`A skill named "${asset.name}" already exists. Confirm to replace it.`, 409);
  }
  if (replaced) fs.rmSync(dir, { recursive: true, force: true });
  const file = writeSkillFiles(root, asset.name, asset.files);
  invalidateSkills();
  return { kind: 'skill', name: asset.name, origin, path: file, replaced };
}
