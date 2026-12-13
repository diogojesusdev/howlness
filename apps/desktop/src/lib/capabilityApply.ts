import { capabilityLiveNow, type CapabilityChange, type CliToolMode } from '@howlness/protocol';
import { api } from './api';
import { installCliTool } from './cliTools';
import { store } from './store.svelte';

const MODE_WORD: Record<CliToolMode, string> = { disabled: 'off', 'read-only': 'read-only', 'read-write': 'read/write' };

/**
 * Does what a capability card says, with the same calls Customize makes, after the user's click. Returns what to tell
 * the agent that asked (the user's own words about what they did), or throws with a reason to show.
 */
export async function applyCapability(change: CapabilityChange): Promise<string> {
  const { target, name, state } = change;
  if (target === 'cli' && state === 'installed') {
    const result = await installCliTool(name);
    if (result.state !== 'done') throw new Error(result.error ?? `Could not install ${name}.`);
    return `I installed ${name}. It is available in your shell now.`;
  }
  if (target === 'cli') {
    await api.post(`/api/cli-tools/${name}`, { mode: state });
    return `I set ${name} to ${MODE_WORD[state as CliToolMode]} in Customize. It applies to this session at once, so you can run the command again.`;
  }
  if (target === 'mcp' && !window.confirm(`Turn on the ${name} MCP server? Howlness will run its program for new sessions, and its tools are added to their prompt.`)) {
    throw new Error('Cancelled.');
  }
  const result = await store.toggleResources({ kind: target === 'mcp' ? 'mcp' : 'skill', ids: [name], disabled: false });
  if (!result) throw new Error(`Could not turn on ${name}.`);
  if (!result.changed.length && result.skipped.includes(name)) throw new Error(`${name} cannot be switched.`);
  return `I turned on the ${name} ${target === 'mcp' ? 'MCP server' : 'skill'}. It ${capabilityLiveNow(change) ? 'applies to this session now' : 'applies to new sessions, not this one'}${target === 'skill' ? '; you can read its SKILL.md meanwhile (list_capabilities gives its path)' : ''}.`;
}
