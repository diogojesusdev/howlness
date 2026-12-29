import fs from 'node:fs';
import path from 'node:path';
import { canonicalSessionValue } from '@howlness/protocol';
import type { AssetContent, AssetInstallResult, AssetOrigin, Preset, ResourceEditState } from '@howlness/protocol';
import { AssetError, assertAssetName, slugify } from './assets.js';
import { BUILTIN_PRESETS } from './config.js';
import { boolField, listField, readFrontmatter, stringField, writeFrontmatter } from './frontmatter.js';
import { fetchGithubAgent } from './asset-github.js';
import { copilotAgentDir, copilotDisabledSubagents, copilotPluginAgentDirs } from './copilot/resources.js';
import { userResourcePath } from './home.js';
import { paths } from './paths.js';
import { resourceOn, scopeOverrideValue } from './capability-scope.js';
import { forget, isDisabled } from './resource-state.js';
import { readJson } from './store.js';
import { fileEditState, overrideReverted, overrideSaved, overrideState, restoreTrackedFile, revertTrackedFile, takeDiscarded, writeTrackedFile } from './resource-edits.js';

const CACHE_TTL_MS = 1200;
/**
 * The parsed agents of each folder, by folder. One folder at a time was enough while sessions shared a checkout, but
 * every worktree session has its own, so a single entry was rewritten (folder scans and Markdown parses) by the next
 * session in the list: `/api/state` then paid for one scan per session.
 */
const agentCaches = new Map<string, { at: number; agents: Preset[] }>();

export function invalidateAgents(): void {
  agentCaches.clear();
}

const TOOL_ALIASES: Record<string, string> = {
  read: 'read',
  view: 'read',
  open: 'read',
  write: 'write',
  create: 'write',
  edit: 'edit',
  replace: 'edit',
  grep: 'grep',
  search: 'grep',
  find: 'find',
  glob: 'find',
  ls: 'ls',
  list: 'ls',
  bash: 'bash',
  shell: 'bash',
  execute: 'bash',
  terminal: 'bash',
  task: 'task',
  agent: 'task',
  ask: 'ask_user',
  ask_user: 'ask_user',
  ask_user_secret: 'ask_user_secret',
  webfetch: 'web_fetch',
  web_fetch: 'web_fetch',
  websearch: 'web_search',
  web_search: 'web_search',
};

const CUSTOM_TOOLS = new Set([
  'ask_user_secret',
  'suggest_next_steps',
  'report_outcome',
  'list_capabilities',
  'request_capability',
  'link_sessions',
  'read_my_notes',
  'pin_skill',
  'set_goal',
  'todo_write',
  'todo_tick',
  'publish_artifact',
  'read_artifacts',
  'start_session',
  'message_session',
  'message_change_master',
  'message_workspace_master',
  'rename_session',
  'archive_sessions',
  'list_sessions',
  'read_session',
  'read_session_artifacts',
  'wait_for_session',
  'start_command',
  'read_command',
  'stop_command',
  'watch_session',
  'unwatch_session',
  'retry_session',
  'resume_session',
  'configure_session',
  'answer_question',
  'openspec_status',
  'openspec_run_stage',
  'openspec_repos',
  'openspec_related_pr_add',
  'openspec_related_pr_remove',
  'record_decision',
  'record_correction',
  'memory_save',
  'memory_update',
  'memory_delete',
  'memory_list',
  'user_memory_save',
  'user_memory_update',
  'user_memory_list',
  'glossary_set',
  'glossary_list',
]);

function mapTools(values: string[] | undefined): string[] | undefined {
  if (!values || values.length === 0) return undefined;
  if (values.some((value) => value === '*' || value.toLowerCase() === 'all')) return undefined;
  const mapped = new Set<string>();
  for (const value of values) {
    const key = value.toLowerCase();
    const hit = TOOL_ALIASES[key] ?? (CUSTOM_TOOLS.has(key) || key.startsWith('ui_') ? key : undefined);
    if (hit) mapped.add(hit);
  }
  return mapped.size ? [...mapped] : undefined;
}

export function builtinAgents(): Preset[] {
  return BUILTIN_PRESETS.map((preset) => ({
    ...preset,
    origin: 'builtin' as const,
    path: null,
    editable: true,
  }));
}

export function agentMarkdown(preset: Preset): string {
  return writeFrontmatter({
    name: preset.name,
    description: preset.description,
    model: preset.model ?? undefined,
    thinking: preset.thinking ?? undefined,
    tools: preset.tools,
    'exclude-tools': preset.excludeTools,
    skills: preset.skills,
    mcp: preset.mcp,
    delegate: preset.delegate,
    hidden: preset.hidden,
    color: preset.color,
  }, preset.systemPromptAppend ?? '');
}

function fileId(file: string): string {
  const base = path.basename(file);
  return base.replace(/\.agent\.md$/i, '').replace(/\.md$/i, '');
}

function parseAgentFile(file: string, origin: AssetOrigin, id: string): Preset | null {
  let raw = '';
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const front = readFrontmatter(raw);
  if (front.error) return null;
  const name = stringField(front.data, 'name') ?? id;
  const description = stringField(front.data, 'description') ?? '';
  return {
    id,
    name,
    description,
    systemPromptAppend: front.body,
    model: stringField(front.data, 'model') ?? null,
    thinking: stringField(front.data, 'thinking') ?? null,
    tools: mapTools(listField(front.data, 'tools')),
    excludeTools: mapTools(listField(front.data, 'exclude-tools', 'exclude_tools')),
    skills: listField(front.data, 'skills'),
    mcp: listField(front.data, 'mcp'),
    delegate: boolField(front.data, 'delegate'),
    hidden: boolField(front.data, 'hidden'),
    color: stringField(front.data, 'color'),
    origin,
    path: file,
    editable: true,
  };
}

function listAgentFiles(dir: string): string[] {
  if (!dir) return [];
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isFile() && /\.(agent\.)?md$/i.test(entry.name))
    .map((entry) => path.join(dir, entry.name));
}

export function userAgentDir(): string {
  return userResourcePath('agents');
}

function projectAgentDir(cwd: string): string {
  return cwd ? path.join(cwd, '.github', 'agents') : '';
}

/** The effective agent inventory: project files are separate, a user file shadows a builtin id. */
export function listAgents(cwd: string, scopeId?: string | null): Preset[] {
  const scope = scopeId ?? '';
  const cacheKey = `${cwd}\u0000${scope}`;
  const now = Date.now();
  const cached = agentCaches.get(cacheKey);
  if (cached && now - cached.at < CACHE_TTL_MS) return cached.agents;
  // Folders come and go with worktrees: drop the entries nothing asks for any more instead of growing forever.
  for (const [key, entry] of agentCaches) if (now - entry.at >= CACHE_TTL_MS) agentCaches.delete(key);
  const builtins = builtinAgents();
  const user = listAgentFiles(userAgentDir())
    .map((file) => {
      const id = fileId(file);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) return null;
      return parseAgentFile(file, 'user', id);
    })
    .filter((entry): entry is Preset => entry !== null);
  const userById = new Map(user.map((entry) => [entry.id, entry]));
  const project = listAgentFiles(projectAgentDir(cwd))
    .map((file) => {
      const stem = fileId(file);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(stem)) return null;
      return parseAgentFile(file, 'project', `project:${stem}`);
    })
    .filter((entry): entry is Preset => entry !== null);

  // The Copilot CLI's own agents: read in place, never copied. Skips its zips and folders.
  const copilot = [copilotAgentDir(), ...copilotPluginAgentDirs().map((entry) => entry.dir)].flatMap((dir) => listAgentFiles(dir))
    .map((file) => {
      const stem = fileId(file);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(stem)) return null;
      return parseAgentFile(file, 'copilot', `copilot:${stem}`);
    })
    .filter((entry): entry is Preset => entry !== null)
    // The same name in two places: the personal one comes first and wins, as in the CLI.
    .filter((entry, index, all) => all.findIndex((other) => other.id === entry.id) === index);

  const result: Preset[] = [];
  for (const preset of builtins) {
    if (userById.has(preset.id)) continue;
    result.push(preset);
  }
  for (const preset of user) {
    if (BUILTIN_PRESETS.some((builtin) => builtin.id === preset.id)) preset.overridesBuiltin = true;
    result.push(preset);
  }
  for (const preset of project) result.push(preset);
  for (const preset of copilot) result.push(preset);
  const copilotOff = new Set(copilotDisabledSubagents());
  for (const preset of result) {
    const edit = agentEditState(preset);
    if (edit) preset.edit = edit;
    if (preset.origin && !resourceOn('agent', preset.origin, preset.id, scopeId)) preset.disabled = true;
    // Off in the Copilot CLI is off app-wide here too; only a workspace override switches it back on.
    else if (preset.origin === 'copilot' && copilotOff.has(copilotSubagentName(preset)) && scopeOverrideValue('agent', 'copilot', preset.id, scopeId) !== 'on') preset.disabled = true;
  }
  agentCaches.set(cacheKey, { at: now, agents: result });
  return result;
}

const builtinAgentKey = (id: string) => `builtin-agent:${id}`;

/** A howlness agent the user changed (their copy) or a Copilot agent file changed in place. */
function agentEditState(preset: Preset): ResourceEditState | undefined {
  if (preset.overridesBuiltin) return overrideState(builtinAgentKey(preset.id), true);
  if (preset.origin === 'builtin') return overrideState(builtinAgentKey(preset.id), false);
  if (preset.origin === 'copilot' && preset.path) return fileEditState(preset.path);
  return undefined;
}

/**
 * The name the Copilot CLI knows a Copilot agent by, as in `subagents.disabledSubagents`: `<plugin>:<file stem>` for a
 * plugin's agent, the `name` in its front matter for a personal one.
 */
export function copilotSubagentName(preset: Pick<Preset, 'id' | 'name' | 'path'>): string {
  const stem = preset.id.replace(/^copilot:/, '');
  const dir = preset.path ? path.dirname(path.resolve(preset.path)) : '';
  const plugin = dir ? copilotPluginAgentDirs().find((entry) => path.resolve(entry.dir) === dir)?.plugin : undefined;
  return plugin ? `${plugin}:${stem}` : preset.name || stem;
}

export function getAgent(id: string | null | undefined, cwd: string, scopeId?: string | null): Preset {
  const agents = listAgents(cwd, scopeId);
  return agents.find((agent) => agent.id === id)
    // A session saved under the Workspace Master's old preset id still finds the preset it was created with.
    ?? agents.find((agent) => agent.id === canonicalSessionValue(String(id ?? '')))
    ?? agents.find((agent) => agent.id === 'default')
    ?? BUILTIN_PRESETS[0]!;
}

export function readAgent(cwd: string, id: string): AssetContent {
  const agent = listAgents(cwd).find((entry) => entry.id === id);
  if (!agent) throw new AssetError(`No persona named "${id}" is available here.`, 404);
  let content = '';
  if (agent.path) {
    try {
      content = fs.readFileSync(agent.path, 'utf8');
    } catch {
      throw new AssetError(`Could not read ${agent.name}.`, 500);
    }
  } else {
    content = agentMarkdown(agent);
  }
  return {
    kind: 'agent',
    name: agent.name,
    origin: agent.origin ?? 'builtin',
    path: agent.path ?? null,
    content,
    editable: true,
    overridesBuiltin: agent.overridesBuiltin,
    ...(agent.edit ? { edit: agent.edit } : {}),
  };
}

function destinationFor(cwd: string, target: 'user' | 'project', id: string): { dir: string; origin: AssetOrigin } {
  if (target === 'project') {
    if (!cwd) throw new AssetError('Choose a folder before installing into it.');
    return { dir: projectAgentDir(cwd), origin: 'project' };
  }
  return { dir: userAgentDir(), origin: 'user' };
}

function validateFileId(cwd: string, id: string, target: 'user' | 'project'): string {
  const bare = target === 'project' && id.startsWith('project:') ? id.slice('project:'.length) : id;
  return assertAssetName(bare, 'Agent');
}

export function saveAgent(input: {
  cwd: string;
  id?: string | null;
  content: string;
  target?: 'user' | 'project';
  overwrite?: boolean;
}): AssetContent {
  const front = readFrontmatter(input.content);
  if (front.error) throw new AssetError(`The persona frontmatter is not valid YAML: ${front.error}`);
  const name = stringField(front.data, 'name');
  if (!name) throw new AssetError('A persona needs a name in its frontmatter.');
  if (!stringField(front.data, 'description')) throw new AssetError('A persona needs a description in its frontmatter.');
  if (input.id?.startsWith('copilot:')) {
    // A Copilot CLI agent is edited where it lives.
    const existing = listAgents(input.cwd).find((entry) => entry.id === input.id);
    if (!existing?.path) throw new AssetError(`No persona named "${input.id}" is available here.`, 404);
    writeTrackedFile(existing.path, input.content.endsWith('\n') ? input.content : `${input.content}\n`);
    invalidateAgents();
    return readAgent(input.cwd, input.id);
  }
  const target = input.target ?? 'user';
  const wanted = input.id ?? null;
  let id = wanted
    ? validateFileId(input.cwd, wanted, target)
    : slugify(name);
  id = slugify(id);
  if (!id) throw new AssetError('Could not derive a file name from that persona name.');
  const { dir } = destinationFor(input.cwd, target, id);
  const file = path.join(dir, `${id}.agent.md`);
  const existed = fs.existsSync(file);
  if (!wanted && existed && input.overwrite !== true) {
    throw new AssetError(`A persona named "${id}" already exists. Confirm to replace it.`, 409);
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, input.content.endsWith('\n') ? input.content : `${input.content}\n`, 'utf8');
  if (target === 'user' && BUILTIN_PRESETS.some((preset) => preset.id === id)) overrideSaved(builtinAgentKey(id));
  invalidateAgents();
  return readAgent(input.cwd, target === 'project' ? `project:${id}` : id);
}

/**
 * Write one uploaded agent file. The id comes from the agent's name. With
 * `dryRun` it validates and reports without writing. Used by the bulk upload.
 */
export function installAgentContent(input: {
  cwd: string;
  content: string;
  target?: 'user' | 'project';
  overwrite?: boolean;
  dryRun?: boolean;
}): { id: string; name: string; description: string; path: string; replaced: boolean } {
  const front = readFrontmatter(input.content);
  if (front.error) throw new AssetError(`The persona frontmatter is not valid YAML: ${front.error}`);
  const name = stringField(front.data, 'name');
  if (!name) throw new AssetError('A persona needs a name in its frontmatter.');
  const description = stringField(front.data, 'description');
  if (!description) throw new AssetError('A persona needs a description in its frontmatter.');
  const id = slugify(name);
  if (!id) throw new AssetError('Could not derive a file name from that persona name.');
  const { dir } = destinationFor(input.cwd, input.target ?? 'user', id);
  const file = path.join(dir, `${id}.agent.md`);
  const replaced = fs.existsSync(file);
  if (replaced && input.overwrite !== true) throw new AssetError(`A persona named "${id}" already exists.`, 409);
  if (input.dryRun) return { id, name, description, path: file, replaced };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, input.content.endsWith('\n') ? input.content : `${input.content}\n`, 'utf8');
  invalidateAgents();
  return { id, name, description, path: file, replaced };
}

/**
 * Back to the original: the howlness version of an agent the user copied, or a Copilot agent's text before howlness
 * changed it. The user's text is kept for `restoreAgent` until they save again.
 */
export function revertAgent(id: string, cwd = ''): boolean {
  if (id.startsWith('copilot:')) {
    const agent = listAgents(cwd).find((entry) => entry.id === id);
    if (!agent?.path || !revertTrackedFile(agent.path)) return false;
    invalidateAgents();
    return true;
  }
  if (!BUILTIN_PRESETS.some((preset) => preset.id === id)) return false;
  const file = path.join(userAgentDir(), `${id}.agent.md`);
  if (!fs.existsSync(file)) return false;
  overrideReverted(builtinAgentKey(id), fs.readFileSync(file, 'utf8'));
  fs.rmSync(file, { force: true });
  invalidateAgents();
  return true;
}

/** Write back the edit `revertAgent` kept. */
export function restoreAgent(id: string, cwd = ''): boolean {
  if (id.startsWith('copilot:')) {
    const agent = listAgents(cwd).find((entry) => entry.id === id);
    if (!agent?.path || !restoreTrackedFile(agent.path)) return false;
    invalidateAgents();
    return true;
  }
  if (!BUILTIN_PRESETS.some((preset) => preset.id === id)) return false;
  const text = takeDiscarded(builtinAgentKey(id));
  if (text === undefined) return false;
  const file = path.join(userAgentDir(), `${id}.agent.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  invalidateAgents();
  return true;
}

export function deleteAgent(cwd: string, id: string): void {
  const agent = listAgents(cwd).find((entry) => entry.id === id);
  if (!agent) throw new AssetError(`No persona named "${id}" is available here.`, 404);
  if (agent.origin === 'builtin' || !agent.path) {
    throw new AssetError('Howlness personas cannot be deleted. Revert an edit instead.');
  }
  const resolved = path.resolve(agent.path);
  const allowed = [
    path.resolve(userAgentDir()),
    path.resolve(projectAgentDir(cwd) || path.join(paths.root(), '.none')),
    path.resolve(copilotAgentDir()),
  ];
  if (!allowed.some((root) => resolved.startsWith(`${root}${path.sep}`))) {
    throw new AssetError('That persona file is outside the library folders.');
  }
  fs.rmSync(resolved, { force: true });
  forget('agent', agent.origin ?? 'user', agent.id);
  invalidateAgents();
}

export async function installAgentFromGithub(input: {
  cwd: string;
  url: string;
  target?: 'user' | 'project';
  overwrite?: boolean;
}): Promise<AssetInstallResult> {
  const asset = await fetchGithubAgent(input.url);
  const id = assertAssetName(slugify(asset.name), 'Agent');
  const target = input.target ?? 'user';
  const { dir, origin } = destinationFor(input.cwd, target, id);
  const file = path.join(dir, `${id}.agent.md`);
  const replaced = fs.existsSync(file);
  if (replaced && input.overwrite !== true) {
    throw new AssetError(`A persona named "${id}" already exists. Confirm to replace it.`, 409);
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, asset.files[0]!.content.endsWith('\n') ? asset.files[0]!.content : `${asset.files[0]!.content}\n`, 'utf8');
  invalidateAgents();
  return { kind: 'agent', name: asset.name, origin, path: file, replaced };
}

/**
 * Older howlness versions kept custom agents in presets.json. Move them to
 * `.agent.md` files once, then keep the old file as a backup.
 */
export function migrateLegacyPresets(): number {
  const legacy = readJson<Preset[]>(paths.presets(), []);
  if (!Array.isArray(legacy) || legacy.length === 0) return 0;
  let written = 0;
  try {
    for (const preset of legacy) {
      if (!preset?.id || !preset.name) continue;
      const id = slugify(preset.id);
      if (!id) continue;
      const file = path.join(userAgentDir(), `${id}.agent.md`);
      if (fs.existsSync(file)) continue;
      fs.mkdirSync(userAgentDir(), { recursive: true });
      fs.writeFileSync(file, agentMarkdown({ ...preset, origin: 'user', path: file }), 'utf8');
      written += 1;
    }
    if (written > 0) {
      invalidateAgents();
      fs.renameSync(paths.presets(), `${paths.presets()}.migrated`);
    }
  } catch {
    // A failed migration keeps presets.json; the next boot retries.
  }
  return written;
}
