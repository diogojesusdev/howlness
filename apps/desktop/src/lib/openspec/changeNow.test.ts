import { describe, expect, it } from 'vitest';
import type { ChangeReport, SessionSummary } from '@howlness/protocol';
import type { ChangeRow } from './changeRow';
import type { GraphNext } from './changeGraph';
import { changeNow } from './changeNow';

const session = (over: Partial<SessionSummary> = {}) => ({ id: 's1', state: 'needs', ...over } as SessionSummary);
const row = (over: Partial<ChangeRow> = {}): ChangeRow => ({ id: 'a', name: 'a', title: 'a', group: 'ready', line: 'Apply working', tone: '', tasks: '', session: null, live: [], next: null, ...over });
const step = (label: string, over: Partial<GraphNext> = {}): GraphNext => ({ label, reason: `${label} is due.`, stage: label, runsChecks: false, ...over });
const steps = [step('Run E2E Validation'), step('Run Code Review')];
const now = (over: Partial<Parameters<typeof changeNow>[0]> = {}) => changeNow({ row: row(), steps, settled: true, report: null, ...over });

describe('the one line and the one button of a change', () => {
  it('puts what waits for the user first, then what runs, then the ranked step', () => {
    const asks = now({ row: row({ group: 'needs', tone: 'needs', session: session() }) });
    expect(asks).toMatchObject({ line: 'Waiting for your answer', button: { label: 'Answer', sessionId: 's1' } });
    expect(asks.others).toHaveLength(2);
    expect(now({ row: row({ group: 'needs', tone: 'needs', session: session({ awaitsApproval: true }) }) })).toMatchObject({ line: 'Waiting for your approval', button: { label: 'Review' } });
    expect(now({ row: row({ group: 'working', tone: 'running', session: session({ state: 'running' }) }) })).toMatchObject({ line: 'Apply working', tone: 'running', button: { label: 'Show' } });
    expect(now()).toMatchObject({ line: 'Run E2E Validation is due.', button: { kind: 'step', label: 'Run E2E Validation' }, others: [{ label: 'Run Code Review' }] });
  });

  it('has no button to the session that is already on screen', () => {
    expect(now({ row: row({ group: 'needs', tone: 'needs', session: session() }), openId: 's1' })).toMatchObject({ line: 'Waiting for your answer', button: null });
  });

  it('suggests no step before GitHub has answered', () => {
    expect(now({ settled: false })).toEqual({ line: 'Checking where it stands…', tone: '', button: null, others: [] });
  });

  it('says in GitHub’s words why checks did not start, and keeps the next step', () => {
    const report = { repos: [{ name: 'app', notStarted: 'recent account payments have failed', pr: { state: 'OPEN' } }], specs: null } as unknown as ChangeReport;
    expect(now({ report })).toMatchObject({ line: 'Checks did not start in app: recent account payments have failed', tone: 'error', button: { label: 'Run E2E Validation' } });
  });
});
