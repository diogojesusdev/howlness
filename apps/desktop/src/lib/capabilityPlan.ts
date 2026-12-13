import type { CapabilityChange, CliToolMode, ScopeCapabilityRequest } from '@howlness/protocol';

/**
 * Where a capability card's click lands. A session asking for access is asking for its own work, so a click sets that
 * workspace's override — except installing a program, which is a fact about this machine, and a session with no
 * workspace (the app's own folder), which has no override to set.
 */
export type CapabilityLevel = 'app' | 'workspace';

export function capabilityLevel(change: CapabilityChange, scopeId?: string | null): CapabilityLevel {
  if (change.target === 'cli' && change.state === 'installed') return 'app';
  return scopeId ? 'workspace' : 'app';
}

/** The body `POST /api/scopes/:id/capabilities` takes for this change. Only called for a workspace. */
export function scopeRequestFor(change: CapabilityChange): ScopeCapabilityRequest {
  if (change.target === 'cli') return { kind: 'cli', ids: [change.name], value: change.state as CliToolMode };
  return { kind: change.target, ids: [change.name], value: 'on' };
}
