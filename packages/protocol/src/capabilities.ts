/**
 * Capabilities: what a session can lean on that the user switches in Customize (skills, MCP servers, CLI tools), and
 * the request an agent makes when it needs one that is off. The agent never changes a setting: it proposes, the app
 * shows a card whose wording comes from here (not from the agent), and a click by the user applies it.
 */
import type { CliToolMode } from './cli-tools.js';
import type { HookTag } from './hooks.js';
import type { AssetOrigin, ResourceKind } from './index.js';

export type CapabilityTarget = 'cli' | 'skill' | 'mcp';

export const CAPABILITY_TARGETS: readonly CapabilityTarget[] = ['cli', 'skill', 'mcp'];

export const isCapabilityTarget = (value: unknown): value is CapabilityTarget =>
  typeof value === 'string' && (CAPABILITY_TARGETS as readonly string[]).includes(value);

/** The states an agent may ask for, per kind: a CLI tool's mode, or "installed"; a skill or MCP server on. */
export const CAPABILITY_STATES: Record<CapabilityTarget, readonly string[]> = {
  cli: ['disabled', 'read-only', 'read-write', 'installed'],
  skill: ['on'],
  mcp: ['on'],
};

/** Where in Customize the setting lives. */
export const CAPABILITY_SECTION: Record<CapabilityTarget, 'cli' | 'skills' | 'mcp'> = { cli: 'cli', skill: 'skills', mcp: 'mcp' };

/** The sections an in-app settings link can open, and the two places a setting lives. */
export const SETTINGS_SECTIONS = ['skills', 'agents', 'mcp', 'cli', 'hooks'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];
export type SettingsLevel = 'app' | 'workspace';

/**
 * The link that takes the user to a setting: `howlness:settings/app/mcp/kubernetes` opens Configure on that tab with
 * the item searched for; `howlness:settings/workspace/mcp/kubernetes` opens this workspace's settings the same way.
 * The name is optional (the tab alone), and is escaped so a name with spaces or slashes still parses.
 */
export function settingsHref(level: SettingsLevel, section: SettingsSection, name?: string): string {
  return `howlness:settings/${level}/${section}${name ? `/${encodeURIComponent(name)}` : ''}`;
}

export interface CapabilityChange {
  target: CapabilityTarget;
  name: string;
  state: string;
}

/**
 * Whether the change gives sessions more reach than they have now: the card says so plainly, and these are the ones
 * where a click is a real decision (a CLI that can change things, a program that runs, an install).
 */
export function capabilityWidens(change: CapabilityChange): boolean {
  if (change.target === 'cli') return change.state === 'read-write' || change.state === 'installed' || change.state === 'read-only';
  return true;
}

/**
 * What the click does, in plain words, for the card and the confirmation. Written here so an agent cannot dress it up.
 * `level` is where the change lands: `workspace` is one workspace's override, which is why the sentence says so.
 */
export function describeCapabilityChange(change: CapabilityChange, level: CapabilityLevel = 'app'): string {
  return `${describeChange(change)}${level === 'workspace' ? ' Only this workspace is affected; every other workspace keeps Configure\'s setting.' : ''}`;
}

/** Which level a capability change lands on. */
export type CapabilityLevel = 'app' | 'workspace';

function describeChange(change: CapabilityChange): string {
  const { target, name, state } = change;
  if (target === 'cli') {
    switch (state as CliToolMode | 'installed') {
      case 'disabled': return `Stops sessions from running ${name}. Commands are refused until you turn it back on.`;
      case 'read-only': return `Lets sessions run ${name} commands that only read (list, get, describe, logs). Anything that changes something is still refused.`;
      case 'read-write': return `Lets sessions run any ${name} command, including ones that change things or delete them. Each still asks for your approval unless the session allows everything.`;
      case 'installed': return `Installs ${name} on this computer with your package manager. Sessions can use it afterwards, as far as its mode allows.`;
    }
    return `Changes how sessions may use ${name}.`;
  }
  if (target === 'skill') return `Turns on the ${name} skill: its instructions load into new sessions, and the agent can read them at once.`;
  return `Turns on the ${name} MCP server: howlness starts its program for new sessions, and its tools are added to their prompt.`;
}

/** The card's button label. */
export function capabilityLabel(change: CapabilityChange): string {
  const { target, name, state } = change;
  if (target === 'cli') {
    if (state === 'installed') return `Install ${name}`;
    return `Set ${name} to ${state === 'read-write' ? 'read/write' : state === 'read-only' ? 'read-only' : 'off'}`;
  }
  return target === 'skill' ? `Turn on the ${name} skill` : `Turn on ${name} (MCP)`;
}

/** Whether the change reaches a session that is already running, or only the ones started after it. */
export const capabilityLiveNow = (change: CapabilityChange): boolean => change.target === 'cli';

// ---------- one workspace's overrides (apps/engine/src/capability-scope.ts) ----------

/** What a workspace stores for one resource: on where Configure has it off, or off where Configure has it on. */
export type ScopeCapabilityValue = 'on' | 'off';

/**
 * A CLI tool's per-workspace setting. Only the mode: installing a program is a machine fact, and the identity
 * (kube context, AWS profile, gh account) is still one app-wide pick.
 */
export interface ScopeCliSetting {
  mode?: CliToolMode;
}

/** What a workspace can switch on or off for itself: the resources, plus agentic hooks (user or shipped). */
export type ScopeResourceKind = ResourceKind | 'hook';

/** What one workspace keeps for itself: only its differences from Configure, keyed `<origin>:<id>` (CLI: tool id). */
export interface ScopeCapabilityOverrides {
  skills: Record<string, ScopeCapabilityValue>;
  agents: Record<string, ScopeCapabilityValue>;
  mcp: Record<string, ScopeCapabilityValue>;
  /** Agentic hooks, keyed `user:<id>` or `builtin:<id>`. */
  hooks: Record<string, ScopeCapabilityValue>;
  /** Skills this workspace marks persistent (`on`) or not (`off`) against Configure, keyed `<origin>:<id>`. */
  persistentSkills: Record<string, ScopeCapabilityValue>;
  cli: Record<string, ScopeCliSetting>;
}

/** One resource as one workspace sees it: what Configure says, what this workspace says, and what that comes to. */
export interface ScopeCapabilityRow {
  kind: ScopeResourceKind;
  /** The resource's name: a skill or agent id, or an MCP server's name. */
  id: string;
  origin: AssetOrigin;
  /** Configure's answer. For an MCP server whose file sets `enabled: false`, this is `off`. */
  inherited: ScopeCapabilityValue;
  /** What this workspace stores, or null when it inherits. */
  override: ScopeCapabilityValue | null;
  effective: ScopeCapabilityValue;
  /** A project or plugin MCP server runs only once it is trusted: an override alone never starts it. */
  trusted?: boolean;
  /** A user copy of a howlness resource, or a server installed from a howlness preset: listed under Howlness. */
  howlness?: boolean;
  /** The group Configure shows this row under (a Copilot CLI plugin's `Plugin · <plugin>`), when it differs from origin. */
  group?: string;
  /** A name to show when it differs from the id: a hook's name. */
  label?: string;
  description?: string;
  /** A hook's audience. `openspec`: only listed in a workspace that has OpenSpec. */
  tag?: HookTag;
  /**
   * Skills only: whether a session keeps this skill's instructions word for word across compactions once it has read
   * it (Configure's answer, this workspace's override, and what that comes to).
   */
  persistent?: boolean;
  persistentInherited?: boolean;
  persistentOverride?: ScopeCapabilityValue | null;
}

/** One CLI tool as one workspace sees it. */
export interface ScopeCliCapabilityRow {
  id: string;
  name: string;
  installed: boolean;
  defaultMode: CliToolMode;
  inheritedMode: CliToolMode;
  /** What this workspace pins, or null when it inherits. */
  overrideMode: CliToolMode | null;
  mode: CliToolMode;
  identityNoun: string;
  /** The identity sessions are told to use: one app-wide pick, shown here so the row is complete. */
  selected: string | null;
}

/** `GET /api/scopes/:scopeId/capabilities`. */
export interface ScopeCapabilities {
  scopeId: string;
  skills: ScopeCapabilityRow[];
  agents: ScopeCapabilityRow[];
  mcp: ScopeCapabilityRow[];
  /** Agentic hooks: yours and the ones howlness ships. */
  hooks: ScopeCapabilityRow[];
  cli: ScopeCliCapabilityRow[];
  /**
   * On the Copilot backend, the skills and MCP servers of the Copilot CLI's own list that this workspace switched off
   * (the CLI's switch is app-wide; a workspace can only turn one of them off for itself). An MCP server switched off
   * here has its tools refused in this workspace's sessions; a skill is named to the agent as not to be used.
   */
  copilotOff?: { skills: string[]; mcp: string[] };
}

/** `POST /api/scopes/:scopeId/capabilities`: `value: null` drops the override and inherits Configure again. `skill-persistent` sets the persistent mark of skills. */
export interface ScopeCapabilityRequest {
  kind: ScopeResourceKind | 'cli' | 'skill-persistent';
  ids: string[];
  value: ScopeCapabilityValue | CliToolMode | null;
}

export interface ScopeCapabilityResult {
  changed: string[];
  /** Ids that are not a resource of this workspace, or that cannot be switched there. */
  skipped: string[];
}

export function isCapabilityChange(value: unknown): value is CapabilityChange {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return isCapabilityTarget(item.target) && typeof item.name === 'string' && !!item.name.trim() && typeof item.state === 'string'
    && CAPABILITY_STATES[item.target].includes(item.state);
}
