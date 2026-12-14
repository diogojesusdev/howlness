import path from 'node:path';
import type { AssetOrigin, ResourceKind } from '@howlness/protocol';
import { OPT_IN_SKILL_NAMES } from './builtin.js';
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
 * disabled, except the few that ship switched off (`optIn`), which are listed in `enabledOptIn` once switched on.
 */
interface StateFile {
  seeded?: boolean;
  /** Opt-in built-in skills the user switched on. */
  enabledOptIn?: string[];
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

export function isDisabled(kind: ResourceKind, origin: AssetOrigin, id: string): boolean {
  if (origin === 'builtin') return isOptInBuiltin(kind, id) && !(load().enabledOptIn ?? []).includes(id);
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
    const changed = ids.filter((id) => isOptInBuiltin(kind, id) && (disabled ? on.delete(id) : !on.has(id) && Boolean(on.add(id))));
    if (changed.length) {
      state.enabledOptIn = [...on].sort();
      save(state);
    }
    return changed;
  }
  const current = new Set(state.disabled[kind]);
  const changed: string[] = [];
  for (const id of ids) {
    const entry = key(origin, id);
    if (disabled && !current.has(entry)) {
      current.add(entry);
      changed.push(id);
    } else if (!disabled && current.delete(entry)) {
      changed.push(id);
    }
  }
  if (changed.length) {
    state.disabled[kind] = [...current].sort();
    save(state);
  }
  return changed;
}

/** Drop a resource's entry when it is removed, so a new one with that name starts enabled. */
export function forget(kind: ResourceKind, origin: AssetOrigin, id: string): void {
  setDisabled(kind, origin, [id], false);
}
