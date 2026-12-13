/**
 * Capabilities: what a session can lean on that the user switches in Customize (skills, MCP servers, CLI tools), and
 * the request an agent makes when it needs one that is off. The agent never changes a setting: it proposes, the app
 * shows a card whose wording comes from here (not from the agent), and a click by the user applies it.
 */
import type { CliToolMode } from './cli-tools.js';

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

/** What the click does, in plain words, for the card and the confirmation. Written here so an agent cannot dress it up. */
export function describeCapabilityChange(change: CapabilityChange): string {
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

export function isCapabilityChange(value: unknown): value is CapabilityChange {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return isCapabilityTarget(item.target) && typeof item.name === 'string' && !!item.name.trim() && typeof item.state === 'string'
    && CAPABILITY_STATES[item.target].includes(item.state);
}
