import path from 'node:path';
import type { AssetOrigin, ResourceKind } from '@howlness/protocol';
import { copilotDisabledNames } from './copilot/resources.js';
import { paths } from './paths.js';
import { readJson, writeJson } from './store.js';

/**
 * Which skills, agents and MCP servers the user switched off in Configure.
 *
 * Howlness keeps this in its own file and never writes the Copilot CLI's
 * settings. The first time it reads the Copilot settings it copies the CLI's
 * `disabledSkills` / `disabledMcpServers` as a starting point; after that the
 * two tools are independent. Keys are `<origin>:<id>`, so a user skill and a
 * Copilot skill with the same name switch independently. Builtins are never
 * disabled.
 */
interface StateFile {
  seeded?: boolean;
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
  if (origin === 'builtin') return false;
  return load().disabled[kind].includes(key(origin, id));
}

/** Switch resources on or off. Returns the ids that actually changed; builtins never do. */
export function setDisabled(kind: ResourceKind, origin: AssetOrigin, ids: string[], disabled: boolean): string[] {
  if (origin === 'builtin') return [];
  const state = load();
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
