import {
  CAPABILITY_SECTION,
  CAPABILITY_STATES,
  CLI_TOOL_MODES,
  capabilityLabel,
  capabilityLiveNow,
  describeCapabilityChange,
  isCapabilityTarget,
  settingsHref,
  type CapabilityChange,
  type CapabilityTarget,
  type CliToolMode,
  type CliToolStatus,
  type CopilotCliResources,
  type HookTag,
  type NextStepItem,
  type SettingsLevel,
  type SettingsSection,
  type ScopeCapabilities,
  type ScopeCapabilityRequest,
  type ScopeCapabilityResult,
  type ScopeCapabilityRow,
  type ScopeCliCapabilityRow,
  type Settings,
} from '@howlness/protocol';
import { invalidateAgents, listAgents } from './agents.js';
import { AssetError } from './assets.js';
import {
  configuredOn,
  overrideKey,
  pruneScopeOverrides,
  resetScopeCapabilities,
  scopeCliMode,
  scopeCopilotOff,
  scopeOverrideValue,
  scopePersistentKeys,
  scopePersistentOverride,
  setScopeCapability,
  setScopeCliMode,
  setScopeSkillPersistent,
} from './capability-scope.js';
import { CLI_TOOLS, cliToolDef, cliToolMode, resolveAllowedIdentities, usesDefaultIdentity } from './cli-tools.js';
import { findBinary, lastDetectedTools } from './cli-tools-detect.js';
import { findRoot } from './features/openspec/detect.js';
import { listMcpServers, trustMcpServer } from './mcp.js';
import { isSkillPersistent } from './resource-state.js';
import { allSkills, cliSkillsKnown, invalidateSkills, listSkills } from './skills.js';

/**
 * What a session can lean on and whether it is on: the skills, MCP servers, agents and CLI tools the user switches in
 * Configure (app-wide) and, for anything a workspace overrides, in that workspace's Workspace settings. `scopeId` is the
 * session's own scope, never its folder: a session works in a worktree, so only the scope can answer this.
 * Names, states and modes only: never an environment value, a header, a token or a path into a credential.
 */
export interface CapabilitySnapshot {
  /** The workspace these answers are for; absent when there is none, so only Configure applies. */
  scopeId?: string;
  cli: Array<{
    id: string;
    name: string;
    mode: string;
    defaultMode: string;
    installed: boolean;
    selected: string | null;
    identityNoun: string;
    overridden: boolean;
    /** The identities the tool has now, when they were detected (empty when nothing has been detected yet). */
    identities: string[];
    /** The identities sessions may use: the user's ticks filtered to what exists, or every one when unticked. */
    allowed: string[];
    /** Where the mode was set, when it is not read/write: this workspace's override or the app-wide setting. */
    setBy?: SettingsLevel;
  }>;
  skills: Array<{ name: string; origin: string; enabled: boolean; optIn: boolean; overridden: boolean; description: string; path: string; offBy?: OffBy; copilotCli?: true }>;
  mcp: Array<{ name: string; origin: string; enabled: boolean; overridden: boolean; transport: string; tools: number; disabledTools: number; onRequest: boolean; offBy?: OffBy; copilotCli?: true }>;
  agents: Array<{ id: string; name: string; origin: string; description: string }>;
}

/** What switched an entry off: the app-wide setting or this workspace's override. */
export type OffBy = SettingsLevel;

/** Where an off entry was switched off; a workspace override only counts when the session has a workspace. */
const offBy = (enabled: boolean, overridden: boolean, scope: string | null): OffBy | undefined =>
  enabled ? undefined : scope && overridden ? 'workspace' : 'app';

export function capabilitySnapshot(
  cwd: string,
  cliTools: Settings['cliTools'],
  scopeId?: string | null,
  detected: CliToolStatus[] = lastDetectedTools(),
  /** The Copilot CLI's own list: given on the Copilot backend, where it replaces howlness's scan of ~/.copilot. */
  copilot?: CopilotCliResources | null,
): CapabilitySnapshot {
  const scope = scopeId ?? null;
  const seen = new Map(detected.map((tool) => [tool.id, tool]));
  const cli = copilot && !copilot.error ? copilot : null;
  const offHere = (kind: 'skill' | 'mcp') => new Set(scopeCopilotOff(kind, scope).map((name) => name.toLowerCase()));
  const offSkills = offHere('skill');
  const offMcp = offHere('mcp');
  return {
    ...(scope ? { scopeId: scope } : {}),
    cli: CLI_TOOLS.map((tool) => {
      const found = seen.get(tool.id);
      const identities = found?.identities.map((item) => item.id) ?? [];
      const selected = found?.selected ?? cliTools?.[tool.id]?.selected ?? null;
      const mode = cliToolMode(cliTools, tool.id, scope);
      const overridden = scopeCliMode(scope, tool.id) !== null;
      return {
        id: tool.id,
        name: tool.name,
        mode,
        defaultMode: tool.defaultMode,
        installed: findBinary(tool.binary) !== null,
        // What sessions are told to use: the user's pick when it still exists, else what the CLI itself uses now.
        selected,
        identityNoun: tool.identityNoun,
        overridden,
        identities,
        allowed: resolveAllowedIdentities(cliTools?.[tool.id]?.allowed, identities, usesDefaultIdentity(tool.identityNoun) ? selected : undefined),
        ...(mode !== 'read-write' ? { setBy: scope && overridden ? 'workspace' as const : 'app' as const } : {}),
      };
    }),
    skills: [
      ...listSkills(cwd, scope).filter((skill) => !cli || skill.origin !== 'copilot').map((skill) => {
        const overridden = scopeOverrideValue('skill', skill.origin, skill.name, scope) !== null;
        return {
          name: skill.name,
          origin: skill.origin,
          enabled: !skill.disabled,
          optIn: Boolean(skill.optIn),
          overridden,
          description: skill.description,
          path: skill.path,
          ...(skill.disabled ? { offBy: offBy(false, overridden, scope) } : {}),
        };
      }),
      ...(cli?.skills ?? []).map((skill) => {
        const here = offSkills.has(skill.name.toLowerCase());
        const enabled = skill.enabled && !here;
        return {
          name: skill.name,
          origin: skill.group,
          enabled,
          optIn: false,
          overridden: here,
          description: skill.group,
          path: skill.detail ?? '',
          copilotCli: true as const,
          ...(enabled ? {} : { offBy: skill.enabled ? 'workspace' as const : 'app' as const }),
        };
      }),
    ],
    mcp: [
      ...listMcpServers(cwd, scope).filter((server) => !cli || (server.origin !== 'copilot' && server.origin !== 'plugin')).map((server) => {
        const overridden = scopeOverrideValue('mcp', server.origin, server.name, scope) !== null;
        return {
          name: server.name,
          origin: server.plugin ? `Plugin · ${server.plugin}` : server.origin,
          enabled: server.enabled,
          overridden,
          transport: server.transport,
          tools: server.tools.length,
          disabledTools: server.disabledTools?.length ?? 0,
          onRequest: Boolean(server.onRequest),
          ...(server.enabled ? {} : { offBy: offBy(false, overridden, scope) }),
        };
      }),
      ...(cli?.mcp ?? []).map((server) => {
        const here = offMcp.has(server.name.toLowerCase());
        const enabled = server.enabled && !here;
        return {
          name: server.name,
          origin: server.group,
          enabled,
          overridden: here,
          transport: 'copilot cli',
          tools: 0,
          disabledTools: 0,
          onRequest: false,
          copilotCli: true as const,
          ...(enabled ? {} : { offBy: server.enabled ? 'workspace' as const : 'app' as const }),
        };
      }),
    ],
    agents: listAgents(cwd, scope).filter((agent) => !agent.hidden && !(agent as { disabled?: boolean }).disabled)
      .map((agent) => ({ id: agent.id, name: agent.name, origin: agent.origin ?? 'builtin', description: agent.description })),
  };
}

const modeWord = (mode: string): string => (mode === 'disabled' ? 'off' : mode === 'read-write' ? 'read/write' : mode);

const SECTION_OF: Record<string, SettingsSection> = { skill: 'skills', mcp: 'mcp', cli: 'cli' };

/** The link to the setting that holds an entry's state: the workspace's own when it overrode it, else Configure. */
const linkTo = (by: OffBy | SettingsLevel | undefined, kind: 'skill' | 'mcp' | 'cli', name: string, label = 'open the setting'): string =>
  `[${label}](${settingsHref(by === 'workspace' ? 'workspace' : 'app', SECTION_OF[kind]!, name)})`;

/** Why an entry is off and where to switch it, in one clause the agent can pass on to the user. */
function whyOff(by: OffBy | undefined, kind: 'skill' | 'mcp', name: string): string {
  if (by === 'workspace') return `switched off in this workspace; switch it on: ${linkTo(by, kind, name)}`;
  return `switched off app-wide in Settings; switch it on: ${linkTo(by, kind, name)}`;
}

/** How a session moves between the identities it may use, per kind; said only when more than one is allowed. */
const SWITCH_HINT: Record<string, string> = {
  account: 'gh auth switch changes it',
  context: 'pass --context <name>, never kubectl config use-context',
  profile: 'pass --profile <name>',
};

/**
 * The identities sessions may use, in words: every GitHub account, kubeconfig context or AWS profile the user left
 * ticked, and which one is active (GitHub) or the default (the others), so the agent knows it may use each of them.
 */
function accountNote(tool: CapabilitySnapshot['cli'][number], withHint = false): string {
  const noun = tool.identityNoun;
  if (!SWITCH_HINT[noun] || !tool.installed) return '';
  if (!tool.identities.length) return '';
  if (!tool.allowed.length) return `no ${noun} allowed (all unticked)`;
  const plural = tool.allowed.length === 1 ? noun : `${noun}s`;
  const notes = [
    tool.selected && tool.allowed.includes(tool.selected) ? `${noun === 'account' ? 'active' : 'default'} ${tool.selected}` : '',
    withHint && tool.allowed.length > 1 ? SWITCH_HINT[noun] : '',
  ].filter(Boolean);
  return `${plural} ${tool.allowed.join(', ')}${notes.length ? ` (${notes.join('; ')})` : ''}`;
}

/**
 * The line every session is given at its start: names and states only, so it stays a few dozen tokens however much
 * is installed. It says when it was true: the agent calls `list_capabilities` for the state now.
 */
export function capabilitySummary(snapshot: CapabilitySnapshot, canRequest = true): string {
  const cli = snapshot.cli.map((tool) => {
    const state = `${tool.id} ${tool.installed ? modeWord(tool.mode) : `${modeWord(tool.mode)}, not installed`}`;
    const accounts = accountNote(tool, true);
    return accounts ? `${state}, ${accounts}` : state;
  }).join('; ');
  const off = snapshot.skills.filter((skill) => !skill.enabled).map((skill) => skill.name);
  const on = snapshot.skills.length - off.length;
  const mcp = snapshot.mcp.map((server) => `${server.name} ${server.enabled ? 'on' : 'off'}`).join(', ');
  const where = snapshot.scopeId
    ? 'the user can change them in Settings or in this workspace\'s settings at any time'
    : 'the user can change them in Settings at any time';
  return [
    `Capabilities when this session started (call list_capabilities for the current state; ${where}):`,
    `- CLI tools in your shell: ${cli}. Off refuses the command, read-only refuses any command that changes something.`,
    `- Skills: ${on} on${off.length ? `; off: ${off.join(', ')}` : ''}.`,
    `- MCP servers: ${mcp || 'none'}.`,
    `- Agents: ${snapshot.agents.length}.`,
    canRequest
      ? 'You cannot change these yourself. When a task needs something that is off, call request_capability: the user gets a card with the exact switch and decides. When something fails because of one, say which setting caused it and give the link list_capabilities prints for it (a howlness:settings link opens that setting).'
      : 'You cannot change these yourself: when a task needs something that is off, say in your reply which setting is needed and why, and give the link list_capabilities prints for it (a howlness:settings link opens that setting).',
  ].join('\n');
}

/** The answer of `list_capabilities`: the detail of one kind, or of all. */
export function capabilityDetail(snapshot: CapabilitySnapshot, kind?: string, canRequest = true): string {
  const want = (name: string) => !kind || kind === 'all' || kind === name;
  const here = snapshot.scopeId ? ' (this workspace)' : '';
  const lines: string[] = [];
  if (want('cli')) {
    lines.push('CLI tools (mode is enforced on every shell command, whatever the session approval mode):');
    for (const tool of snapshot.cli) {
      const parts = [`${tool.id}: ${modeWord(tool.mode)}${tool.mode === tool.defaultMode ? ' (default)' : ''}${tool.overridden ? here : ''}`, tool.installed ? 'installed' : 'NOT installed'];
      const accounts = accountNote(tool);
      if (accounts) parts.push(accounts);
      else if (tool.selected) parts.push(`${tool.identityNoun} ${tool.selected}`);
      if (tool.setBy && tool.mode !== 'read-write') parts.push(`set ${tool.setBy === 'workspace' ? 'in this workspace' : 'app-wide'}; change it: ${linkTo(tool.setBy, 'cli', tool.id)}`);
      lines.push(`- ${parts.join(', ')}`);
    }
  }
  if (want('skills')) {
    lines.push('Skills (on = loaded into sessions; read a skill\'s SKILL.md to use it):');
    for (const skill of snapshot.skills) lines.push(`- ${skill.name}: ${skill.enabled ? 'on' : 'OFF'}${skill.overridden ? here : ''}${skill.optIn ? ' (ships off)' : ''} — ${skill.description.slice(0, 110)} [file: ${skill.path}]${skill.enabled ? '' : ` (${whyOff(skill.offBy, 'skill', skill.name)})`}`);
  }
  if (want('mcp')) {
    lines.push('MCP servers:');
    if (!snapshot.mcp.length) lines.push('- none configured');
    for (const server of snapshot.mcp) {
      lines.push(`- ${server.name} (${server.origin}, ${server.transport}): ${server.enabled ? 'on' : 'OFF'}${server.overridden ? here : ''}${server.tools ? `, ${server.tools} tools` : ''}${server.disabledTools ? `, ${server.disabledTools} of them switched off` : ''}${server.onRequest ? ', attached only to sessions that ask for it' : ''}${server.enabled ? '' : ` (${whyOff(server.offBy, 'mcp', server.name)})`}`);
    }
  }
  if (want('agents')) {
    lines.push('Agents (presets for `task` and new sessions):');
    for (const agent of snapshot.agents) lines.push(`- ${agent.id}: ${agent.description.slice(0, 100)}`);
  }
  if (canRequest) lines.push('\nTo have one switched, call request_capability (kind, name, state, reason). Nothing changes until the user clicks.');
  else lines.push('\nYou cannot switch these yourself: say in your reply which one is needed and why.');
  return lines.join('\n');
}

export type CapabilityRequestResult =
  | { ok: true; step: NextStepItem; change: CapabilityChange; live: boolean }
  | { ok: false; error: string };

/**
 * Checks an agent's request against what exists and what it is now, and makes the card. The wording on the card is
 * the app's (`describeCapabilityChange`); the agent's reason is shown as the reason. A request for what is already
 * so, for something that does not exist, or for a state outside the closed list is refused with the reason.
 *
 * The click lands on the workspace the session belongs to (`snapshot.scopeId`), not on Configure: a session asking
 * for access is asking for its own work, and a click must never change every workspace at once.
 */
export function capabilityRequest(raw: unknown, snapshot: CapabilitySnapshot): CapabilityRequestResult {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const kind = String(input.kind ?? '').trim().toLowerCase();
  const target: CapabilityTarget | null = isCapabilityTarget(kind) ? kind : kind === 'skills' ? 'skill' : kind === 'cli_tool' ? 'cli' : null;
  if (!target) return { ok: false, error: 'kind must be cli, skill or mcp.' };
  const name = String(input.name ?? '').trim();
  const state = String(input.state ?? '').trim().toLowerCase().replace('readwrite', 'read-write').replace('read/write', 'read-write').replace('readonly', 'read-only').replace(/^(off|disable)$/, 'disabled');
  if (!name) return { ok: false, error: 'name is required.' };
  if (!CAPABILITY_STATES[target].includes(state)) return { ok: false, error: `state for ${target} must be one of: ${CAPABILITY_STATES[target].join(', ')}.` };
  const reason = String(input.reason ?? '').trim().slice(0, 300);
  if (!reason) return { ok: false, error: 'reason is required: say in one sentence what you need it for.' };

  if (target === 'cli') {
    const tool = snapshot.cli.find((item) => item.id === name.toLowerCase());
    if (!tool) return { ok: false, error: `no CLI tool called ${name}; they are: ${snapshot.cli.map((item) => item.id).join(', ')}.` };
    if (state === 'installed' ? tool.installed : tool.mode === state) return { ok: false, error: `${tool.id} is already ${state === 'installed' ? 'installed' : modeWord(state)}.` };
    return card({ target, name: tool.id, state }, reason, snapshot.scopeId);
  }
  if (target === 'skill') {
    const skill = snapshot.skills.find((item) => item.name === name);
    if (!skill) return { ok: false, error: `no skill called ${name}; call list_capabilities to see them.` };
    if (skill.enabled) return { ok: false, error: `the ${name} skill is already on.` };
    return card({ target, name, state }, reason, appWideInCopilot(skill) ? undefined : snapshot.scopeId);
  }
  const server = snapshot.mcp.find((item) => item.name === name);
  if (!server) return { ok: false, error: `no MCP server called ${name}; call list_capabilities to see them.` };
  if (server.enabled) return { ok: false, error: `the ${name} MCP server is already on.` };
  return card({ target, name, state }, reason, appWideInCopilot(server) ? undefined : snapshot.scopeId);
}

/** The Copilot CLI's switch is app-wide: a workspace cannot turn on what the CLI has off, so the card goes there. */
const appWideInCopilot = (entry: { copilotCli?: true; offBy?: OffBy }): boolean => Boolean(entry.copilotCli) && entry.offBy === 'app';

function card(change: CapabilityChange, reason: string, scopeId?: string): CapabilityRequestResult {
  const section = CAPABILITY_SECTION[change.target];
  const level = scopeId ? 'workspace' : 'app';
  return {
    ok: true,
    change,
    live: capabilityLiveNow(change),
    step: {
      label: capabilityLabel(change),
      hint: `${describeCapabilityChange(change, level)}${capabilityLiveNow(change) ? '' : ' Applies to new sessions.'}`,
      prompt: `Asked by the agent: ${reason} (Settings → ${section === 'cli' ? 'CLI tools' : section === 'skills' ? 'Skills' : 'MCP servers'}${scopeId ? ', this workspace' : ', app-wide'})`,
      action: { kind: 'capability', ...change, ...(scopeId ? { scope_id: scopeId } : {}) },
    },
  };
}

/** One agentic hook as the Capabilities tab needs it: the hooks feature registers the list (it owns the store). */
export interface HookCapabilitySource {
  id: string;
  name?: string;
  origin: 'user' | 'builtin';
  enabled: boolean;
  /** The user's edit of a hook howlness ships. */
  howlness?: boolean;
  description?: string;
  /** The hook's audience: an `openspec` hook is only listed in an OpenSpec workspace. */
  tag?: HookTag;
}

let hookSource: () => HookCapabilitySource[] = () => [];

/** The hooks feature hands over its list, so a workspace can switch a hook on or off for itself. */
export function provideHookCapabilities(list: () => HookCapabilitySource[]): void {
  hookSource = list;
}

/** What one row of a workspace's Capabilities tab says: Configure's answer, this workspace's, and the result. */
function row(kind: 'skill' | 'agent' | 'mcp', origin: ScopeCapabilityRow['origin'], id: string, scopeId: string, extra: Partial<ScopeCapabilityRow> = {}, inheritedOn = configuredOn(kind, origin, id)): ScopeCapabilityRow {
  const inherited = inheritedOn ? 'on' : 'off';
  const override = scopeOverrideValue(kind, origin, id, scopeId);
  return { kind, id, origin, inherited, override, effective: override ?? inherited, ...extra };
}

/**
 * The workspace's own view of its capabilities (`GET /api/scopes/:scopeId/capabilities`), built from the same lists a
 * session gets so a row can never claim something the session does not see.
 */
export function scopeCapabilitiesView(cwd: string, settings: Settings['cliTools'], scopeId: string, tools: CliToolStatus[]): ScopeCapabilities {
  return {
    scopeId,
    skills: listSkills(cwd).map((skill) => {
      const persistentInherited = isSkillPersistent(skill.origin, skill.name);
      const persistentOverride = scopePersistentOverride(skill.origin, skill.name, scopeId);
      return row('skill', skill.origin, skill.name, scopeId, {
        description: skill.description,
        ...(skill.overridesBuiltin ? { howlness: true } : {}),
        persistent: persistentOverride ? persistentOverride === 'on' : persistentInherited,
        persistentInherited,
        persistentOverride,
      }, !skill.disabled);
    }),
    agents: listAgents(cwd).map((agent) => row('agent', agent.origin ?? 'builtin', agent.id, scopeId, { description: agent.description, ...(agent.overridesBuiltin ? { howlness: true } : {}) })),
    mcp: listMcpServers(cwd).map((server) => row('mcp', server.origin, server.name, scopeId, {
      // A project or plugin server runs only once it is trusted; an override alone starts nothing.
      trusted: server.trusted,
      ...(server.plugin ? { group: `Plugin · ${server.plugin}` } : {}),
      ...(server.preset ? { howlness: true } : {}),
      description: server.transport === 'stdio' ? server.summary : `${server.transport} ${server.summary}`,
    }, !server.disabled)),
    hooks: hookSource()
      // An OpenSpec hook means nothing in a workspace without OpenSpec, so that workspace does not list it.
      .filter((hook) => hook.tag !== 'openspec' || findRoot(cwd))
      .map((hook): ScopeCapabilityRow => {
      const inherited = hook.enabled ? 'on' : 'off';
      const override = scopeOverrideValue('hook', hook.origin, hook.id, scopeId);
      return { kind: 'hook', id: hook.id, origin: hook.origin, inherited, override, effective: override ?? inherited, ...(hook.howlness ? { howlness: true } : {}), ...(hook.name && hook.name !== hook.id ? { label: hook.name } : {}), ...(hook.tag ? { tag: hook.tag } : {}), description: hook.description };
    }),
    cli: tools.map((tool): ScopeCliCapabilityRow => {
      const inherited = cliToolMode(settings, tool.id);
      const override = scopeCliMode(scopeId, tool.id);
      return {
        id: tool.id,
        name: tool.name,
        installed: tool.installed,
        defaultMode: tool.defaultMode,
        inheritedMode: inherited,
        overrideMode: override,
        mode: override ?? inherited,
        identityNoun: tool.identityNoun,
        selected: tool.selected ?? null,
      };
    }),
  };
}

/**
 * Switches capabilities for one workspace (`POST /api/scopes/:id/capabilities`). `value: null` drops the override and
 * follows Configure again. Howlness's own list of a Copilot CLI resource is theirs, not ours, so on the Copilot
 * backend a `copilot`-origin row is skipped instead of storing an override the CLI would ignore.
 */
export function applyScopeCapability(input: {
  scopeId: string;
  scopePath: string;
  settings: Settings;
  request: ScopeCapabilityRequest;
  /** On the Copilot backend: the CLI's own list of skills and MCP servers for this folder, plugins included. */
  copilotList?: Pick<CopilotCliResources, 'skills' | 'mcp'> | null;
}): ScopeCapabilityResult {
  const { scopeId, scopePath, settings, request, copilotList } = input;
  const ids = Array.isArray(request.ids)
    ? [...new Set(request.ids.filter((id): id is string => typeof id === 'string' && !!id.trim()))]
    : [];
  if (ids.length === 0) throw new AssetError('Pick at least one capability.');
  const changed: string[] = [];
  const skipped: string[] = [];
  const value = request.value;

  if (request.kind === 'cli') {
    if (value !== null && !(CLI_TOOL_MODES as readonly string[]).includes(value)) throw new AssetError('A CLI tool is off, read-only or read/write.');
    for (const id of ids) {
      if (!cliToolDef(id)) {
        skipped.push(id);
        continue;
      }
      if (setScopeCliMode(scopeId, id, (value as CliToolMode | null) ?? null)) changed.push(id);
    }
    return { changed, skipped };
  }

  if (request.kind === 'hook') {
    if (value !== null && value !== 'on' && value !== 'off') throw new AssetError('Say whether to switch it on or off.');
    const hooks = new Map(hookSource().map((hook) => [hook.id, hook.origin]));
    for (const id of ids) {
      const origin = hooks.get(id);
      if (!origin) skipped.push(id);
      else if (setScopeCapability(scopeId, 'hook', origin, id, value)) changed.push(id);
    }
    pruneScopeOverrides(scopeId, { hooks: new Set([...hooks].map(([id, origin]) => overrideKey(origin, id))) });
    return { changed, skipped };
  }
  if (request.kind === 'skill-persistent') {
    if (value !== null && value !== 'on' && value !== 'off') throw new AssetError('Say whether to mark it persistent or not.');
    const skills = new Map(allSkills(scopePath, scopeId).map((skill) => [skill.name, skill.origin]));
    for (const id of ids) {
      const origin = skills.get(id);
      if (!origin) skipped.push(id);
      else if (setScopeSkillPersistent(scopeId, origin, id, value)) changed.push(id);
    }
    invalidateSkills();
    // Until the Copilot CLI's list has been read, a mark on one of its skills cannot be told from a deleted skill's: kept.
    const keep = cliSkillsKnown() ? [] : scopePersistentKeys(scopeId).filter((key) => key.startsWith('copilot:'));
    pruneScopeOverrides(scopeId, { persistentSkills: new Set([...allSkills(scopePath, scopeId).map((skill) => overrideKey(skill.origin, skill.name)), ...keep]) });
    return { changed, skipped };
  }
  if (request.kind !== 'skill' && request.kind !== 'agent' && request.kind !== 'mcp') throw new AssetError('Unknown resource kind.');
  if (value !== null && value !== 'on' && value !== 'off') throw new AssetError('Say whether to switch it on or off.');
  const kind = request.kind;
  const known = new Map<string, ScopeCapabilityRow['origin']>();
  if (kind === 'skill') for (const skill of listSkills(scopePath)) known.set(skill.name, skill.origin);
  else if (kind === 'agent') for (const agent of listAgents(scopePath)) known.set(agent.id, agent.origin ?? 'builtin');
  else for (const server of listMcpServers(scopePath)) known.set(server.name, server.origin);
  // The Copilot CLI's entries (plugins too), as the CLI reports them: the switch a workspace may set on them is "off".
  const copilotCli = copilotBackend(settings) && kind !== 'agent' && copilotList
    ? new Map((kind === 'skill' ? copilotList.skills : copilotList.mcp).map((row) => [row.name, row.enabled]))
    : null;
  for (const name of copilotCli?.keys() ?? []) known.set(name, 'copilot');

  for (const id of ids) {
    const origin = known.get(id);
    if (!origin) {
      skipped.push(id);
      continue;
    }
    let next = value as 'on' | 'off' | null;
    if (origin === 'copilot' && copilotBackend(settings) && kind !== 'agent') {
      // The CLI's own switch is app-wide and howlness cannot start what it has off: a workspace can only turn one off.
      const cliOn = copilotCli?.get(id);
      if (cliOn === undefined || (next === 'on' && !cliOn)) {
        skipped.push(id);
        continue;
      }
      if (next === 'on') next = null;
    }
    if (kind === 'mcp' && next === 'on') {
      // The same go-ahead Configure gives: a project server runs only after it is trusted, and an override alone never
      // starts a program the user has not seen.
      try {
        trustMcpServer(scopePath, id);
      } catch {
        skipped.push(id);
        continue;
      }
    }
    if (setScopeCapability(scopeId, kind, origin, id, next)) changed.push(id);
  }

  if (kind === 'skill') invalidateSkills();
  if (kind === 'agent') invalidateAgents();
  const cliKeys = (rows: Array<{ name: string }> | undefined) => (copilotBackend(settings) && copilotList ? (rows ?? []).map((row) => overrideKey('copilot', row.name)) : []);
  pruneScopeOverrides(scopeId, {
    skills: new Set([...listSkills(scopePath).map((skill) => overrideKey(skill.origin, skill.name)), ...cliKeys(copilotList?.skills), ...keepCopilot('skill', scopeId, copilotList)]),
    agents: new Set(listAgents(scopePath).map((agent) => overrideKey(agent.origin ?? 'builtin', agent.id))),
    mcp: new Set([...listMcpServers(scopePath).map((server) => overrideKey(server.origin, server.name)), ...cliKeys(copilotList?.mcp), ...keepCopilot('mcp', scopeId, copilotList)]),
    cli: new Set(CLI_TOOLS.map((tool) => tool.id)),
  });
  return { changed, skipped };
}

const copilotBackend = (settings: Settings) => settings.backend === 'copilot';

/** Without the CLI's list (it could not be read), the workspace's Copilot entries are kept rather than pruned. */
function keepCopilot(kind: 'skill' | 'mcp', scopeId: string, copilotList: unknown): string[] {
  return copilotList ? [] : scopeCopilotOff(kind, scopeId).map((name) => overrideKey('copilot', name));
}

/** `DELETE /api/scopes/:id/capabilities`: follow Configure again for everything in this workspace. */
export function clearScopeCapabilities(scopeId: string): void {
  resetScopeCapabilities(scopeId);
  invalidateSkills();
  invalidateAgents();
}
