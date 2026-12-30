import path from 'node:path';
import type { AssetOrigin, ResourceKind } from '@howlness/protocol';
import { OPT_IN_SKILL_NAMES, WORKSPACE_DEFAULT_SKILL_NAMES } from './builtin.js';
import { copilotDisabledNames } from './copilot/resources.js';
import { paths } from './paths.js';
import { readJson, writeJson } from './store.js';

/**
 * Which skills, agents and MCP servers the user switched off in Configure.
 *
 * Howlness keeps this in its own file. The first time it reads the Copilot
 * settings it copies the CLI's `disabledSkills` / `disabledMcpServers` as a
 * starting point. A switch on a Copilot entry is applied in the CLI as well
 * (`copilot skill|mcp enable|disable`, and `subagents.disabledSubagents` in its
 * settings.json for agents), so both tools agree. Keys are `<origin>:<id>`, so a user skill and a
 * Copilot skill with the same name switch independently. Builtins are never
 * disabled, except opt-in skills: enabledOptIn records an explicit on choice. For workspace-dependent defaults,
 * disabled.skill also records an explicit off choice so a store default cannot undo it.
 */
interface StateFile {
  seeded?: boolean;
  /** Opt-in built-in skills the user switched on. */
  enabledOptIn?: string[];
  /** Skills (`<origin>:<id>`) whose instructions a session keeps verbatim across compactions once it has read them. */
  persistentSkills?: string[];
  /** Plugin MCP servers (`plugin:<id>`) the user explicitly switched on, even when the plugin ships them off. */
  enabledPlugins?: string[];
  disabled: Record<ResourceKind, string[]>;
}

function stateFile(): string {
  return path.join(paths.root(), 'resource-state.json');
}

function empty(): StateFile {
  return { disabled: { skill: [], agent: [], mcp: [] } };
}

function key(origin: AssetOrigin | 'copilot', id: string): string {
  return `${origin}:${id}`;
}

function load(): StateFile {
  const raw = readJson<Partial<StateFile>>(stateFile(), {});
  const state = empty();
  state.seeded = raw.seeded === true;
  if (Array.isArray(raw.enabledOptIn)) state.enabledOptIn = raw.enabledOptIn.filter((entry): entry is string => typeof entry === 'string');
  if (Array.isArray(raw.persistentSkills)) state.persistentSkills = raw.persistentSkills.filter((entry): entry is string => typeof entry === 'string');
  if (Array.isArray(raw.enabledPlugins)) state.enabledPlugins = raw.enabledPlugins.filter((entry): entry is string => typeof entry === 'string');
  for (const kind of ['skill', 'agent', 'mcp'] as const) {
    const list = raw.disabled?.[kind];
    if (Array.isArray(list)) state.disabled[kind] = list.filter((entry): entry is string => typeof entry === 'string');
  }
  if (!state.seeded) {
    // Mirror the Copilot CLI's own choices once. If its settings are missing, try again next time.
    const copilot = copilotDisabledNames();
    if (copilot) {
      state.disabled.skill = [...new Set([...state.disabled.skill, ...copilot.skills.map((name) => key('copilot', name))])];
      state.disabled.mcp = [...new Set([...state.disabled.mcp, ...copilot.mcp.map((name) => key('copilot', name))])];
      state.seeded = true;
      save(state);
    }
  }
  return state;
}

function save(state: StateFile): void {
  writeJson(stateFile(), state);
}

export function isDisabled(kind: ResourceKind, origin: AssetOrigin, id: string, defaultOn = false): boolean {
  if (origin === 'builtin') {
    if (!isOptInBuiltin(kind, id)) return false;
    const state = load();
    if ((state.enabledOptIn ?? []).includes(id)) return false;
    if (state.disabled[kind].includes(key(origin, id))) return true;
    return !defaultOn;
  }
  return load().disabled[kind].includes(key(origin, id));
}

/** Switch resources on or off. Returns the ids that actually changed; only the opt-in built-in skills can be switched. */
/** Whether a built-in is one of the few that start switched off. */
export function isOptInBuiltin(kind: ResourceKind, id: string): boolean {
  return kind === 'skill' && OPT_IN_SKILL_NAMES.has(id);
}

export function setDisabled(kind: ResourceKind, origin: AssetOrigin, ids: string[], disabled: boolean): string[] {
  const state = load();
  if (origin === 'builtin') {
    const on = new Set(state.enabledOptIn ?? []);
    const off = new Set(state.disabled[kind]);
    const changed: string[] = [];
    for (const id of ids) {
      if (!isOptInBuiltin(kind, id)) continue;
      const entry = key(origin, id);
      let updated = disabled ? on.delete(id) : !on.has(id);
      if (!disabled) on.add(id);
      if (WORKSPACE_DEFAULT_SKILL_NAMES.has(id)) {
        if (disabled && !off.has(entry)) {
          off.add(entry);
          updated = true;
        } else if (!disabled && off.delete(entry)) updated = true;
      }
      if (updated) changed.push(id);
    }
    if (changed.length) {
      state.enabledOptIn = [...on].sort();
      state.disabled[kind] = [...off].sort();
      save(state);
    }
    return changed;
  }
  const current = new Set(state.disabled[kind]);
  const enabledPlugins = new Set(state.enabledPlugins ?? []);
  const changed: string[] = [];
  for (const id of ids) {
    const entry = key(origin, id);
    let changedOne = false;
    if (disabled && !current.has(entry)) {
      current.add(entry);
      changedOne = true;
    } else if (!disabled && current.delete(entry)) {
      changedOne = true;
    }
    if (kind === 'mcp' && origin === 'plugin') {
      if (disabled) {
        if (enabledPlugins.delete(entry)) changedOne = true;
      } else if (!enabledPlugins.has(entry)) {
        enabledPlugins.add(entry);
        changedOne = true;
      }
    }
    if (changedOne) changed.push(id);
  }
  if (changed.length) {
    state.disabled[kind] = [...current].sort();
    if (kind === 'mcp' && origin === 'plugin') state.enabledPlugins = [...enabledPlugins].sort();
    save(state);
  }
  return changed;
}

/** Whether the user explicitly switched a plugin MCP server on (needed when the plugin ships it disabled). */
export function isPluginMcpOn(origin: AssetOrigin, id: string): boolean {
  if (origin !== 'plugin') return false;
  return (load().enabledPlugins ?? []).includes(key(origin, id));
}

/** Whether Configure marks this skill persistent: a session that reads it keeps its instructions across compactions. */
export function isSkillPersistent(origin: AssetOrigin, id: string): boolean {
  return (load().persistentSkills ?? []).includes(key(origin, id));
}

/** Mark skills persistent or not in Configure. Returns the ids that actually changed. */
export function setSkillPersistent(origin: AssetOrigin, ids: string[], persistent: boolean): string[] {
  const state = load();
  const current = new Set(state.persistentSkills ?? []);
  const changed: string[] = [];
  for (const id of ids) {
    const entry = key(origin, id);
    if (persistent ? !current.has(entry) && current.add(entry) : current.delete(entry)) changed.push(id);
  }
  if (changed.length) {
    state.persistentSkills = [...current].sort();
    save(state);
  }
  return changed;
}

/** Drop a resource's entry when it is removed, so a new one with that name starts enabled. */
export function forget(kind: ResourceKind, origin: AssetOrigin, id: string): void {
  if (kind === 'mcp' && origin === 'plugin') {
    const state = load();
    const entry = key(origin, id);
    const disabled = state.disabled[kind].filter((value) => value !== entry);
    const enabledPlugins = state.enabledPlugins ?? [];
    const remaining = enabledPlugins.filter((value) => value !== entry);
    if (disabled.length !== state.disabled[kind].length || remaining.length !== enabledPlugins.length) {
      state.disabled[kind] = disabled;
      if (remaining.length) state.enabledPlugins = remaining;
      else delete state.enabledPlugins;
      save(state);
    }
  } else {
    setDisabled(kind, origin, [id], false);
  }
  if (kind === 'skill') setSkillPersistent(origin, [id], false);
}
