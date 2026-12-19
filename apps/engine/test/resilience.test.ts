import { describe, expect, it } from 'vitest';
import { backoffMs, DEFAULT_RESILIENCE, isTransientError, recoveryOptions, recoveryRefusal, resilienceLimits, shellTimeout, transientNote } from '../src/resilience.js';

describe('isTransientError', () => {
  it.each([
    'read ECONNRESET', 'fetch failed', 'Provider returned error 503 Service Unavailable', '429 Too Many Requests',
    'The operation timed out', 'Overloaded', 'upstream connect error', '502 Bad Gateway', 'socket hang up', 'terminated',
  ])('retries %s', (text) => expect(isTransientError(text)).toBe(true));

  it.each([
    'OpenRouter rejected the API key (401)', '403 Forbidden', 'This model\'s maximum context length is 128000 tokens',
    'prompt is too long', 'Insufficient credits', '400 Bad Request', 'Aborted by the user', 'blocked by content policy',
    'quota exceeded (429)', '', null, undefined, 'something odd happened',
  ])('does not retry %s', (text) => expect(isTransientError(text as string)).toBe(false));
});

describe('backoffMs', () => {
  const at = (attempt: number, random: number) => backoffMs(attempt, { baseMs: 1000, maxMs: 10_000, random: () => random });

  it('doubles per attempt, between half and all of the step', () => {
    expect([at(1, 1), at(2, 1), at(3, 1)]).toEqual([1000, 2000, 4000]);
    expect([at(1, 0), at(2, 0), at(3, 0)]).toEqual([500, 1000, 2000]);
  });

  it('caps the wait', () => {
    expect(at(10, 1)).toBe(10_000);
    expect(at(10, 0)).toBe(5000);
  });
});

describe('resilienceLimits', () => {
  it('uses the defaults for missing or silly settings', () => {
    expect(resilienceLimits(undefined)).toEqual(DEFAULT_RESILIENCE);
    expect(resilienceLimits({ resilience: { transientRetries: -2, commandTimeoutSeconds: Number.NaN } }).transientRetries).toBe(0);
    expect(resilienceLimits({ resilience: { transientRetries: 99 } }).transientRetries).toBe(10);
  });

  it('never lets the default timeout exceed the maximum', () => {
    const limits = resilienceLimits({ resilience: { commandTimeoutSeconds: 5000, commandMaxTimeoutSeconds: 100 } });
    expect(limits.commandTimeoutSeconds).toBe(100);
  });
});

describe('shellTimeout', () => {
  const limits = { ...DEFAULT_RESILIENCE, commandTimeoutSeconds: 600, commandMaxTimeoutSeconds: 1800 };

  it('gives a command without a timeout the default and leaves other tools alone', () => {
    expect(shellTimeout('bash', { command: 'ls' }, limits)).toBe(600);
    expect(shellTimeout('powershell', { command: 'ls', timeout: 0 }, limits)).toBe(600);
    expect(shellTimeout('read', { path: 'a' }, limits)).toBeNull();
  });

  it('honours a longer opt-in up to the maximum', () => {
    expect(shellTimeout('bash', { command: 'x', timeout: 1200 }, limits)).toBe(1200);
    expect(shellTimeout('bash', { command: 'x', timeout: 99_999 }, limits)).toBe(1800);
  });

  it('adds no timeout when the default is turned off', () => {
    expect(shellTimeout('bash', { command: 'x' }, { ...limits, commandTimeoutSeconds: 0 })).toBeNull();
  });
});

describe('recoveryRefusal', () => {
  const lead = { id: 'lead', lead: true };
  const failed = { id: 'child', state: 'error' as const, launchedBy: 'lead', recoveries: 0 };

  it('lets a lead retry a failed session it launched, and resume an interrupted one', () => {
    expect(recoveryRefusal(lead, failed, 'retry', 3)).toBeNull();
    expect(recoveryRefusal(lead, { ...failed, state: 'interrupted' }, 'resume', 3)).toBeNull();
  });

  it('lets a lead recover a session it watches', () => {
    expect(recoveryRefusal(lead, { ...failed, launchedBy: null, watchedBy: ['lead'] }, 'retry', 3)).toBeNull();
  });

  it('refuses everyone but the leads, and sessions the lead has no claim on', () => {
    expect(recoveryRefusal({ id: 'w', lead: false }, failed, 'retry', 3)).toMatch(/only the Workspace Master/);
    expect(recoveryRefusal(lead, { ...failed, launchedBy: 'other' }, 'retry', 3)).toMatch(/did not start/);
    expect(recoveryRefusal(lead, null, 'retry', 3)).toMatch(/no session/);
    expect(recoveryRefusal(lead, { ...failed, id: 'lead' }, 'retry', 3)).toMatch(/itself/);
  });

  it('points at the other tool when the state does not match, and refuses a working session', () => {
    expect(recoveryRefusal(lead, { ...failed, state: 'interrupted' }, 'retry', 3)).toMatch(/resume_session/);
    expect(recoveryRefusal(lead, failed, 'resume', 3)).toMatch(/retry_session/);
    expect(recoveryRefusal(lead, { ...failed, state: 'idle' }, 'retry', 3)).toMatch(/not failed/);
    expect(recoveryRefusal(lead, { ...failed, running: true }, 'retry', 3)).toMatch(/still working/);
  });

  it('stops at the cap and sends the lead to the user', () => {
    expect(recoveryRefusal(lead, { ...failed, recoveries: 2 }, 'retry', 3)).toBeNull();
    expect(recoveryRefusal(lead, { ...failed, recoveries: 3 }, 'retry', 3)).toMatch(/tell the user/);
  });
});

describe('texts', () => {
  it('names the recovery tool and how many are left', () => {
    expect(recoveryOptions('error', 1, 3)).toContain('retry_session');
    expect(recoveryOptions('interrupted', 0, 3)).toContain('resume_session');
    expect(recoveryOptions('error', 3, 3)).toMatch(/do not recover it again/);
  });

  it('tells the agent not to repeat finished work after a transient retry', () => {
    expect(transientNote('503')).toMatch(/do not repeat completed steps/);
  });
});
