import { describe, expect, it } from 'vitest';
import { NOT_MANAGED, applyArgs, launcherFromEnv, parseUpdateStatus } from './update-status';

describe('parseUpdateStatus', () => {
  it('reports the pending version and what is running', () => {
    expect(parseUpdateStatus(JSON.stringify({ active: '0.1.4', pending: '0.1.5', heldBack: null, lastError: null })))
      .toEqual({ managed: true, current: '0.1.4', pending: '0.1.5', heldBack: null, lastError: null, launcherOutdated: null });
  });

  it('ignores a pending version that is the one already running', () => {
    expect(parseUpdateStatus(JSON.stringify({ active: '0.1.5', pending: '0.1.5' })).pending).toBeNull();
  });

  it('carries the reasons an update was refused', () => {
    const status = parseUpdateStatus(JSON.stringify({ active: '0.1.4', heldBack: '0.1.5', lastError: 'boot check failed', launcherOutdated: '0.2.0' }));
    expect(status).toMatchObject({ heldBack: '0.1.5', lastError: 'boot check failed', launcherOutdated: '0.2.0' });
  });

  it('treats a missing or unreadable file as nothing pending, not as an error', () => {
    expect(parseUpdateStatus(null)).toEqual({ ...NOT_MANAGED, managed: true });
    expect(parseUpdateStatus('{not json')).toEqual({ ...NOT_MANAGED, managed: true });
  });
});

describe('launcher environment', () => {
  it('needs all three variables the launcher sets', () => {
    expect(launcherFromEnv({ HOWLNESS_HOME: 'h', HOWLNESS_LAUNCHER: 'l', HOWLNESS_NODE_PATH: 'n' })).toEqual({ home: 'h', launcher: 'l', node: 'n' });
    expect(launcherFromEnv({ HOWLNESS_HOME: 'h', HOWLNESS_LAUNCHER: 'l' })).toBeNull();
    expect(launcherFromEnv({})).toBeNull();
  });

  it('asks the launcher to wait for this process before it starts the new version', () => {
    expect(applyArgs('/l/bin.mjs', 42)).toEqual(['/l/bin.mjs', 'start', '--after=42']);
  });
});
