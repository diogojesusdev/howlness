import {
  CAPABILITY_SECTION,
  CAPABILITY_STATES,
  capabilityLabel,
  capabilityLiveNow,
  describeCapabilityChange,
  isCapabilityTarget,
  type CapabilityChange,
  type CapabilityTarget,
  type NextStepItem,
  type Settings,
} from '@howlness/protocol';
import { listAgents } from './agents.js';
import { CLI_TOOLS, cliToolMode } from './cli-tools.js';
import { findBinary } from './cli-tools-detect.js';
import { listMcpServers } from './mcp.js';
import { listSkills } from './skills.js';

/**
 * What a session can lean on and whether it is on: the skills, MCP servers, agents and CLI tools the user switches in
 * Customize. Names, states and modes only: never an environment value, a header, a token or a path into a credential.
 */
export interface CapabilitySnapshot {
  cli: Array<{ id: string; name: string; mode: string; defaultMode: string; installed: boolean; selected: string | null; identityNoun: string }>;
  skills: Array<{ name: string; origin: string; enabled: boolean; optIn: boolean; description: string; path: string }>;
  mcp: Array<{ name: string; origin: string; enabled: boolean; transport: string; tools: number; disabledTools: number; onRequest: boolean }>;
  agents: Array<{ id: string; name: string; origin: string; description: string }>;
}

export function capabilitySnapshot(cwd: string, cliTools: Settings['cliTools']): CapabilitySnapshot {
  return {
    cli: CLI_TOOLS.map((tool) => ({
      id: tool.id,
      name: tool.name,
      mode: cliToolMode(cliTools, tool.id),
      defaultMode: tool.defaultMode,
      installed: findBinary(tool.binary) !== null,
      selected: cliTools?.[tool.id]?.selected ?? null,
      identityNoun: tool.identityNoun,
    })),
    skills: listSkills(cwd).map((skill) => ({ name: skill.name, origin: skill.origin, enabled: !skill.disabled, optIn: Boolean(skill.optIn), description: skill.description, path: skill.path })),
    mcp: listMcpServers(cwd).map((server) => ({
      name: server.name,
      origin: server.origin,
      enabled: server.enabled,
      transport: server.transport,
      tools: server.tools.length,
      disabledTools: server.disabledTools?.length ?? 0,
      onRequest: Boolean(server.onRequest),
    })),
    agents: listAgents(cwd).filter((agent) => !agent.hidden && !(agent as { disabled?: boolean }).disabled)
      .map((agent) => ({ id: agent.id, name: agent.name, origin: agent.origin ?? 'builtin', description: agent.description })),
  };
}

const modeWord = (mode: string): string => (mode === 'disabled' ? 'off' : mode === 'read-write' ? 'read/write' : mode);

/**
 * The line every session is given at its start: names and states only, so it stays a few dozen tokens however much
 * is installed. It says when it was true: the agent calls `list_capabilities` for the state now.
 */
export function capabilitySummary(snapshot: CapabilitySnapshot, canRequest = true): string {
  const cli = snapshot.cli.map((tool) => `${tool.id} ${tool.installed ? modeWord(tool.mode) : `${modeWord(tool.mode)}, not installed`}`).join('; ');
  const off = snapshot.skills.filter((skill) => !skill.enabled).map((skill) => skill.name);
  const on = snapshot.skills.length - off.length;
  const mcp = snapshot.mcp.map((server) => `${server.name} ${server.enabled ? 'on' : 'off'}`).join(', ');
  return [
    'Capabilities when this session started (call list_capabilities for the current state; the user can change them in Customize at any time):',
    `- CLI tools in your shell: ${cli}. Off refuses the command, read-only refuses any command that changes something.`,
    `- Skills: ${on} on${off.length ? `; off: ${off.join(', ')}` : ''}.`,
    `- MCP servers: ${mcp || 'none'}.`,
    `- Agents: ${snapshot.agents.length}.`,
    canRequest
      ? 'You cannot change these yourself. When a task needs something that is off, call request_capability: the user gets a card with the exact switch and decides.'
      : 'You cannot change these yourself: when a task needs something that is off, tell the user which setting in Customize to switch.',
  ].join('\n');
}

/** The answer of `list_capabilities`: the detail of one kind, or of all. */
export function capabilityDetail(snapshot: CapabilitySnapshot, kind?: string): string {
  const want = (name: string) => !kind || kind === 'all' || kind === name;
  const lines: string[] = [];
  if (want('cli')) {
    lines.push('CLI tools (mode is enforced on every shell command, whatever the session approval mode):');
    for (const tool of snapshot.cli) {
      const parts = [`${tool.id}: ${modeWord(tool.mode)}${tool.mode === tool.defaultMode ? ' (default)' : ''}`, tool.installed ? 'installed' : 'NOT installed'];
      if (tool.selected) parts.push(`${tool.identityNoun} ${tool.selected}`);
      lines.push(`- ${parts.join(', ')}`);
    }
  }
  if (want('skills')) {
    lines.push('Skills (on = loaded into sessions; read a skill\'s SKILL.md to use it):');
    for (const skill of snapshot.skills) lines.push(`- ${skill.name}: ${skill.enabled ? 'on' : 'OFF'}${skill.optIn ? ' (ships off)' : ''} — ${skill.description.slice(0, 110)}${skill.enabled ? '' : ` [file: ${skill.path}]`}`);
  }
  if (want('mcp')) {
    lines.push('MCP servers:');
    if (!snapshot.mcp.length) lines.push('- none configured');
    for (const server of snapshot.mcp) {
      lines.push(`- ${server.name} (${server.origin}, ${server.transport}): ${server.enabled ? 'on' : 'OFF'}, ${server.tools} tools${server.disabledTools ? `, ${server.disabledTools} of them switched off` : ''}${server.onRequest ? ', attached only to sessions that ask for it' : ''}`);
    }
  }
  if (want('agents')) {
    lines.push('Agents (presets for `task` and new sessions):');
    for (const agent of snapshot.agents) lines.push(`- ${agent.id}: ${agent.description.slice(0, 100)}`);
  }
  lines.push('\nTo have one switched, call request_capability (kind, name, state, reason). Nothing changes until the user clicks.');
  return lines.join('\n');
}

export type CapabilityRequestResult =
  | { ok: true; step: NextStepItem; change: CapabilityChange; live: boolean }
  | { ok: false; error: string };

/**
 * Checks an agent's request against what exists and what it is now, and makes the card. The wording on the card is
 * the app's (`describeCapabilityChange`); the agent's reason is shown as the reason. A request for what is already
 * so, for something that does not exist, or for a state outside the closed list is refused with the reason.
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
    return card({ target, name: tool.id, state }, reason);
  }
  if (target === 'skill') {
    const skill = snapshot.skills.find((item) => item.name === name);
    if (!skill) return { ok: false, error: `no skill called ${name}; call list_capabilities to see them.` };
    if (skill.enabled) return { ok: false, error: `the ${name} skill is already on.` };
    return card({ target, name, state }, reason);
  }
  const server = snapshot.mcp.find((item) => item.name === name);
  if (!server) return { ok: false, error: `no MCP server called ${name}; call list_capabilities to see them.` };
  if (server.enabled) return { ok: false, error: `the ${name} MCP server is already on.` };
  return card({ target, name, state }, reason);
}

function card(change: CapabilityChange, reason: string): CapabilityRequestResult {
  const section = CAPABILITY_SECTION[change.target];
  return {
    ok: true,
    change,
    live: capabilityLiveNow(change),
    step: {
      label: capabilityLabel(change),
      hint: `${describeCapabilityChange(change)}${capabilityLiveNow(change) ? '' : ' Applies to new sessions.'}`,
      prompt: `Asked by the agent: ${reason} (Customize → ${section === 'cli' ? 'CLI tools' : section === 'skills' ? 'Skills' : 'MCP servers'})`,
      action: { kind: 'capability', ...change },
    },
  };
}
