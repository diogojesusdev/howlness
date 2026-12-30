import type { AssetOrigin, ResourceKind, ResourceToggleRequest, ResourceToggleResult, SkillPersistentRequest, SkillPersistentResult } from '@howlness/protocol';
import { AssetError } from './assets.js';
import { copilotSubagentName, invalidateAgents, listAgents } from './agents.js';
import { setCopilotSubagentsDisabled } from './copilot/resources.js';
import { listMcpServers, toggleMcpServer } from './mcp.js';
import { isOptInBuiltin, setDisabled, setSkillPersistent } from './resource-state.js';
import { allSkills, invalidateSkills, listSkills } from './skills.js';

interface Row {
  id: string;
  origin: AssetOrigin;
}

function rowsOf(kind: ResourceKind, cwd: string): Row[] {
  if (kind === 'skill') return listSkills(cwd).map((skill) => ({ id: skill.name, origin: skill.origin }));
  if (kind === 'agent') return listAgents(cwd).map((agent) => ({ id: agent.id, origin: agent.origin ?? 'builtin' }));
  return listMcpServers(cwd).map((server) => ({ id: server.name, origin: server.origin }));
}

/** Every resource howlness lists of a kind, by id, with where it comes from. */
export function resourceOrigins(kind: ResourceKind, cwd: string): Map<string, string> {
  return new Map(rowsOf(kind, cwd).map((row) => [row.id, row.origin]));
}

/** Mark skills persistent (or not) in Configure. Unlike switching a skill off, any skill can be marked, builtins included. */
export function setSkillsPersistent(input: SkillPersistentRequest): SkillPersistentResult {
  if (typeof input.persistent !== 'boolean') throw new AssetError('Say whether to mark the skill persistent or not.');
  const ids = [...new Set(Array.isArray(input.ids) ? input.ids.filter((id): id is string => typeof id === 'string' && !!id.trim()) : [])];
  if (ids.length === 0) throw new AssetError('Pick at least one skill.');
  const known = new Set(allSkills(input.cwd ?? '').filter((skill) => skill.origin === input.origin).map((skill) => skill.name));
  const found = ids.filter((id) => known.has(id));
  const changed = setSkillPersistent(input.origin, found, input.persistent);
  invalidateSkills();
  return { changed, skipped: ids.filter((id) => !known.has(id)) };
}

/** Howlness's own (builtin)
 * resources are refused: they are listed under `skipped`, never changed.
 */
export function toggleResources(input: ResourceToggleRequest): ResourceToggleResult {
  const { kind } = input;
  if (kind !== 'skill' && kind !== 'agent' && kind !== 'mcp') throw new AssetError('Unknown resource kind.');
  if (typeof input.disabled !== 'boolean') throw new AssetError('Say whether to disable or enable.');
  const cwd = input.cwd ?? '';
  const rows = rowsOf(kind, cwd);
  let targets: Row[];
  if (input.all) {
    if (!input.origin) throw new AssetError('Say which group to switch (origin).');
    targets = rows.filter((row) => row.origin === input.origin);
  } else {
    const wanted = new Set(Array.isArray(input.ids) ? input.ids : []);
    if (wanted.size === 0) throw new AssetError('Pick at least one resource.');
    targets = rows.filter((row) => wanted.has(row.id) && (!input.origin || row.origin === input.origin));
  }
  const changed: string[] = [];
  const skipped: string[] = [];
  const known = new Set(targets.map((row) => row.id));
  for (const id of input.all ? [] : (input.ids ?? [])) if (!known.has(id)) skipped.push(id);

  const byOrigin = new Map<AssetOrigin, string[]>();
  for (const row of targets) {
    if (row.origin === 'builtin' && !isOptInBuiltin(kind, row.id)) {
      skipped.push(row.id);
      continue;
    }
    byOrigin.set(row.origin, [...(byOrigin.get(row.origin) ?? []), row.id]);
  }
  for (const [origin, ids] of byOrigin) {
    if (kind === 'mcp') {
      // MCP keeps its own switch (the server's file, or our state for a Copilot server) and its trust.
      for (const id of ids) {
        toggleMcpServer(cwd, id, !input.disabled);
        changed.push(id);
      }
    } else if (kind === 'agent' && origin === 'copilot') {
      // A Copilot agent's switch is the CLI's own (`subagents.disabledSubagents`), so both tools agree on it.
      const agents = new Map(listAgents(cwd).map((agent) => [agent.id, agent]));
      const byName = new Map(ids.map((id) => [copilotSubagentName(agents.get(id)!), id]));
      try {
        setCopilotSubagentsDisabled([...byName.keys()], input.disabled);
      } catch (error) {
        throw new AssetError(`Could not change the Copilot CLI's agent settings: ${error instanceof Error ? error.message : String(error)}`);
      }
      // Copilot's list is the one that counts; an older howlness-only switch would otherwise keep it off.
      setDisabled(kind, origin, ids, false);
      changed.push(...ids);
    } else {
      changed.push(...setDisabled(kind, origin, ids, input.disabled));
    }
  }
  if (kind === 'skill') invalidateSkills();
  if (kind === 'agent') invalidateAgents();
  return { kind, changed, skipped };
}
