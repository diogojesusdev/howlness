import type { AssetOrigin, ResourceKind, ResourceToggleRequest, ResourceToggleResult } from '@howlness/protocol';
import { AssetError } from './assets.js';
import { invalidateAgents, listAgents } from './agents.js';
import { listMcpServers, toggleMcpServer } from './mcp.js';
import { isOptInBuiltin, setDisabled } from './resource-state.js';
import { invalidateSkills, listSkills } from './skills.js';

interface Row {
  id: string;
  origin: AssetOrigin;
}

function rowsOf(kind: ResourceKind, cwd: string): Row[] {
  if (kind === 'skill') return listSkills(cwd).map((skill) => ({ id: skill.name, origin: skill.origin }));
  if (kind === 'agent') return listAgents(cwd).map((agent) => ({ id: agent.id, origin: agent.origin ?? 'builtin' }));
  return listMcpServers(cwd).map((server) => ({ id: server.name, origin: server.origin }));
}

/**
 * Switch resources on or off without deleting them. Howlness's own (builtin)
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
    } else {
      changed.push(...setDisabled(kind, origin, ids, input.disabled));
    }
  }
  if (kind === 'skill') invalidateSkills();
  if (kind === 'agent') invalidateAgents();
  return { kind, changed, skipped };
}
