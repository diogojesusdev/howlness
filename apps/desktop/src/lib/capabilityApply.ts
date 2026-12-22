import { capabilityLiveNow, type CapabilityChange, type CliToolMode } from '@howlness/protocol';
import { api } from './api';
import { capabilityLevel, scopeRequestFor } from './capabilityPlan';
import { installCliTool } from './cliTools';
import { store } from './store.svelte';
import { confirmAction } from './ui/confirm.svelte';

const MODE_WORD: Record<CliToolMode, string> = { disabled: 'off', 'read-only': 'read-only', 'read-write': 'read/write' };

/**
 * Does what a capability card says, after the user's click. A session with a workspace gets that workspace's override
 * (its own Capabilities tab shows it); a session with none, and an install, use the app-wide setting. Returns what to
 * tell the agent that asked (the user's own words about what they did), or throws with a reason to show.
 */
export async function applyCapability(change: CapabilityChange & { scopeId?: string }): Promise<string> {
  const { target, name, state } = change;
  const scope = change.scopeId ? store.scope(change.scopeId) : null;
  const level = capabilityLevel(change, change.scopeId);
  const here = level === 'workspace' ? ` for ${scope?.label ?? 'this workspace'}` : ' in Capabilities';

  if (target === 'cli' && state === 'installed') {
    const result = await installCliTool(name);
    if (result.state !== 'done') throw new Error(result.error ?? `Could not install ${name}.`);
    return `I installed ${name}. It is available in your shell now.`;
  }
  if (level === 'workspace' && change.scopeId) {
    if (target === 'mcp') {
      if (!(await confirmAction({
        title: `Turn on the ${name} MCP server for ${scope?.label ?? 'this workspace'}?`,
        body: "Howlness will run its program for that workspace's new sessions, and its tools are added to their prompt.",
        action: 'Turn on',
        icon: 'plug',
      }))) {
        throw new Error('Cancelled.');
      }
    }
    const result = await store.setScopeCapability(change.scopeId, scopeRequestFor(change));
    if (!result) throw new Error(`Could not change ${name}.`);
    if (!result.changed.length) {
      throw new Error(result.skipped.includes(name)
        ? `${name} cannot be switched in this workspace (it does not exist here, or its own CLI keeps the switch).`
        : `${name} is already ${target === 'cli' ? MODE_WORD[state as CliToolMode] : 'on'}.`);
    }
    if (target === 'cli') return `I set ${name} to ${MODE_WORD[state as CliToolMode]} for this workspace. It applies to its sessions at their next command, so you can run the command again.`;
    return `I turned on the ${name} ${target === 'mcp' ? 'MCP server' : 'skill'} for this workspace. It applies to new sessions there, not this one${target === 'skill' ? '; you can read its SKILL.md meanwhile (list_capabilities gives its path)' : ''}.`;
  }
  if (target === 'cli') {
    await api.post(`/api/cli-tools/${name}`, { mode: state });
    return `I set ${name} to ${MODE_WORD[state as CliToolMode]}${here}. It applies to this session at once, so you can run the command again.`;
  }
  if (target === 'mcp' && !(await confirmAction({
    title: `Turn on the ${name} MCP server?`,
    body: 'Howlness will run its program for new sessions, and its tools are added to their prompt.',
    action: 'Turn on',
    icon: 'plug',
  }))) {
    throw new Error('Cancelled.');
  }
  const result = await store.toggleResources({ kind: target === 'mcp' ? 'mcp' : 'skill', ids: [name], disabled: false });
  if (!result) throw new Error(`Could not turn on ${name}.`);
  if (!result.changed.length && result.skipped.includes(name)) throw new Error(`${name} cannot be switched.`);
  return `I turned on the ${name} ${target === 'mcp' ? 'MCP server' : 'skill'}${here}. It ${capabilityLiveNow(change) ? 'applies to this session now' : 'applies to new sessions, not this one'}${target === 'skill' ? '; you can read its SKILL.md meanwhile (list_capabilities gives its path)' : ''}.`;
}
