import fs from 'node:fs';
import path from 'node:path';
import type {
  AssetOrigin,
  CliToolMode,
  ResourceKind,
  ScopeCapabilityOverrides,
  ScopeResourceKind,
  ScopeCapabilityValue,
  ScopeCliSetting,
} from '@howlness/protocol';
import { CLI_TOOL_MODES } from '@howlness/protocol';
import { paths } from './paths.js';
import { isDisabled, isSkillPersistent } from './resource-state.js';
import { readJson, writeJson } from './store.js';

/**
 * Per-workspace capabilities: what one workspace keeps for itself against Configure, which stays the app-wide default.
 *
 * A workspace stores only its differences, keyed `<origin>:<id>` (CLI tools: the tool id), so a resource that comes or
 * goes keeps following Configure until the user says otherwise here. State lives in the app's own folder
 * (`<dataDir>/capabilities/<scopeId>.json`), never in the workspace: a cloned repository must not be able to grant
 * itself `kubectl` or `aws` access by committing a file.
 *
 * Everything that answers "what does a session of this scope see" resolves here, so precedence lives in one place:
 * the scope's override when it has one, else Configure (`resource-state.json` and the server's own config file).
 */
const SCOPE_ID = /^[A-Za-z0-9_-]+$/;
const CACHE_TTL_MS = 600;

const FIELD: Record<ScopeResourceKind, 'skills' | 'agents' | 'mcp' | 'hooks'> = { skill: 'skills', agent: 'agents', mcp: 'mcp', hook: 'hooks' };
const KINDS = ['skill', 'agent', 'mcp', 'hook'] as const;

export function scopeCapabilitiesFile(scopeId: string): string {
  if (!SCOPE_ID.test(scopeId)) throw new Error('Invalid scope id');
  return path.join(paths.root(), 'capabilities', `${scopeId}.json`);
}

/** `<origin>:<id>`, the same vocabulary `resource-state.json` uses for the app-wide switches. */
export function overrideKey(origin: AssetOrigin, id: string): string {
  return `${origin}:${id}`;
}

function emptyOverrides(): ScopeCapabilityOverrides {
  return { skills: {}, agents: {}, mcp: {}, hooks: {}, persistentSkills: {}, cli: {} };
}

function valueOf(raw: unknown): ScopeCapabilityValue | null {
  return raw === 'on' || raw === 'off' ? raw : null;
}

function readFile(scopeId: string): ScopeCapabilityOverrides {
  const raw = readJson<Partial<Record<keyof ScopeCapabilityOverrides, unknown>>>(scopeCapabilitiesFile(scopeId), {});
  const overrides = emptyOverrides();
  for (const field of [...KINDS.map((kind) => FIELD[kind]), 'persistentSkills' as const]) {
    const list = raw[field];
    if (!list || typeof list !== 'object' || Array.isArray(list)) continue;
    for (const [key, value] of Object.entries(list as Record<string, unknown>)) {
      const clean = valueOf(value);
      if (clean) overrides[field][key] = clean;
    }
  }
  const cli = raw.cli;
  if (cli && typeof cli === 'object' && !Array.isArray(cli)) {
    for (const [tool, setting] of Object.entries(cli as Record<string, unknown>)) {
      const mode = (setting as ScopeCliSetting | null)?.mode;
      if (mode && (CLI_TOOL_MODES as readonly string[]).includes(mode)) overrides.cli[tool] = { mode };
    }
  }
  return overrides;
}

function isEmpty(overrides: ScopeCapabilityOverrides): boolean {
  return countOf(overrides) === 0;
}

function countOf(overrides: ScopeCapabilityOverrides): number {
  return Object.keys(overrides.skills).length + Object.keys(overrides.agents).length
    + Object.keys(overrides.mcp).length + Object.keys(overrides.hooks).length
    + Object.keys(overrides.persistentSkills).length + Object.keys(overrides.cli).length;
}

/** Every write tells the callers whose caches hold the old answer (skills and agents are cached per folder and
 * scope), so a switch is visible as soon as it is stored, not after the cache expires. */
const listeners: Array<() => void> = [];

export function onCapabilityScopeChange(listener: () => void): void {
  listeners.push(listener);
}

function cacheKey(scopeId: string): string {
  return `${paths.root()}\u0000${scopeId}`;
}

function writeFile(scopeId: string, overrides: ScopeCapabilityOverrides): void {
  const file = scopeCapabilitiesFile(scopeId);
  cache.delete(cacheKey(scopeId));
  if (isEmpty(overrides)) {
    fs.rmSync(file, { force: true });
  } else {
    writeJson(file, { version: 1, ...overrides });
  }
  for (const listener of listeners) listener();
}

const cache = new Map<string, { at: number; overrides: ScopeCapabilityOverrides }>();

/** The overrides of one workspace, or null when none is named (a caller with no scope sees only Configure). */
export function scopeOverrides(scopeId?: string | null): ScopeCapabilityOverrides | null {
  if (!scopeId || !SCOPE_ID.test(scopeId)) return null;
  const key = cacheKey(scopeId);
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.overrides;
  if (!fs.existsSync(scopeCapabilitiesFile(scopeId))) {
    const empty = emptyOverrides();
    cache.set(key, { at: now, overrides: empty });
    return empty;
  }
  const overrides = readFile(scopeId);
  cache.set(key, { at: now, overrides });
  return overrides;
}

/** What this workspace stores for one resource, or null when it inherits Configure. */
export function scopeOverrideValue(kind: ScopeResourceKind, origin: AssetOrigin, id: string, scopeId?: string | null): ScopeCapabilityValue | null {
  return scopeOverrides(scopeId)?.[FIELD[kind]][overrideKey(origin, id)] ?? null;
}

/** What Configure says on its own, before any workspace override. */
export function configuredOn(kind: ResourceKind, origin: AssetOrigin, id: string, defaultOn = false): boolean {
  return !isDisabled(kind, origin, id, defaultOn);
}

/** Whether a session of `scopeId` has this resource: its workspace's override, else Configure. */
export function resourceOn(kind: ResourceKind, origin: AssetOrigin, id: string, scopeId?: string | null, defaultOn = false): boolean {
  const override = scopeOverrideValue(kind, origin, id, scopeId);
  return override ? override === 'on' : configuredOn(kind, origin, id, defaultOn);
}

/** What this workspace says about a skill's persistent mark, or null when it inherits Configure's. */
export function scopePersistentOverride(origin: AssetOrigin, id: string, scopeId?: string | null): ScopeCapabilityValue | null {
  return scopeOverrides(scopeId)?.persistentSkills[overrideKey(origin, id)] ?? null;
}

/** Whether a session of `scopeId` keeps this skill's instructions across compactions once it has read it: the workspace's override, else Configure. */
export function skillPersistent(origin: AssetOrigin, id: string, scopeId?: string | null): boolean {
  const override = scopePersistentOverride(origin, id, scopeId);
  return override ? override === 'on' : isSkillPersistent(origin, id);
}

/** The skills (`origin:id`) this workspace has a persistent mark for. */
export function scopePersistentKeys(scopeId: string): string[] {
  return Object.keys(scopeOverrides(scopeId)?.persistentSkills ?? {});
}

/** Sets or drops (`null`) one skill's persistent mark in one workspace. Returns whether anything changed. */
export function setScopeSkillPersistent(scopeId: string, origin: AssetOrigin, id: string, value: ScopeCapabilityValue | null): boolean {
  const overrides = scopeOverrides(scopeId) ?? emptyOverrides();
  const key = overrideKey(origin, id);
  const before = overrides.persistentSkills[key] ?? null;
  if (value === null) delete overrides.persistentSkills[key];
  else overrides.persistentSkills[key] = value;
  if ((overrides.persistentSkills[key] ?? null) === before) return false;
  writeFile(scopeId, overrides);
  return true;
}

/** The mode this workspace pins for a CLI tool, or null when it inherits Configure's. */
export function scopeCliMode(scopeId: string | null | undefined, toolId: string): CliToolMode | null {
  const mode = scopeOverrides(scopeId)?.cli[toolId]?.mode;
  return mode && (CLI_TOOL_MODES as readonly string[]).includes(mode) ? mode : null;
}

/**
 * Switches one resource in one workspace. Returns whether anything changed; the global rules (a builtin that
 * Configure cannot switch) do not apply here, because a workspace may hide any builtin and turn an opt-in one on.
 */
export function setScopeCapability(
  scopeId: string,
  kind: ScopeResourceKind,
  origin: AssetOrigin,
  id: string,
  value: ScopeCapabilityValue | null,
): boolean {
  const overrides = scopeOverrides(scopeId) ?? emptyOverrides();
  const list = overrides[FIELD[kind]];
  const key = overrideKey(origin, id);
  const before = list[key] ?? null;
  if (value === null) delete list[key];
  else list[key] = value;
  if ((list[key] ?? null) === before) return false;
  writeFile(scopeId, overrides);
  return true;
}

export function setScopeCliMode(scopeId: string, toolId: string, mode: CliToolMode | null): boolean {
  const overrides = scopeOverrides(scopeId) ?? emptyOverrides();
  const before = overrides.cli[toolId]?.mode ?? null;
  if (mode === null) delete overrides.cli[toolId];
  else if ((CLI_TOOL_MODES as readonly string[]).includes(mode)) overrides.cli[toolId] = { mode };
  else return false;
  if ((overrides.cli[toolId]?.mode ?? null) === before) return false;
  writeFile(scopeId, overrides);
  return true;
}

/**
 * Drops entries whose resource is no longer discovered here, and CLI tools that are gone. A workspace's list of
 * overrides is shown as a count, so a stale key would report a difference that no row can explain.
 */
export function pruneScopeOverrides(
  scopeId: string,
  known: Partial<Record<'skills' | 'agents' | 'mcp' | 'hooks' | 'cli' | 'persistentSkills', Set<string>>>,
): void {
  const overrides = scopeOverrides(scopeId);
  if (!overrides) return;
  let changed = false;
  for (const kind of KINDS) {
    const list = overrides[FIELD[kind]];
    const have = known[FIELD[kind]];
    if (!have) continue;
    for (const key of Object.keys(list)) {
      if (!have.has(key)) {
        delete list[key];
        changed = true;
      }
    }
  }
  for (const tool of known.cli ? Object.keys(overrides.cli) : []) {
    if (!known.cli!.has(tool)) {
      delete overrides.cli[tool];
      changed = true;
    }
  }
  // A persistent mark follows its skill: when the skill is gone, so is the mark.
  for (const key of known.persistentSkills ? Object.keys(overrides.persistentSkills) : []) {
    if (!known.persistentSkills!.has(key)) {
      delete overrides.persistentSkills[key];
      changed = true;
    }
  }
  if (changed) writeFile(scopeId, overrides);
}

/** The `copilot`-origin skills or MCP servers this workspace switched off, by name. */
export function scopeCopilotOff(kind: 'skill' | 'mcp', scopeId?: string | null): string[] {
  const list = scopeOverrides(scopeId)?.[FIELD[kind]] ?? {};
  return Object.entries(list).filter(([key, value]) => key.startsWith('copilot:') && value === 'off').map(([key]) => key.slice('copilot:'.length));
}

/** How many settings this workspace keeps of its own: the number its tab shows. */
export function scopeOverrideCount(scopeId: string): number {
  const overrides = scopeOverrides(scopeId);
  return overrides ? countOf(overrides) : 0;
}

/** Follow Configure again for everything in this workspace. */
export function resetScopeCapabilities(scopeId: string): void {
  writeFile(scopeId, emptyOverrides());
}

/** The scope is gone: its file goes with it, like its memory and artifacts. */
export function removeScopeCapabilities(scopeId: string): void {
  cache.delete(cacheKey(scopeId));
  try {
    fs.rmSync(scopeCapabilitiesFile(scopeId), { force: true });
  } catch {
    // A scope id from an older store may not match the pattern; there is nothing to remove then.
  }
}
