import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ASPECTS,
  approachResultText,
  executeApproachRun,
  mergeFindings,
  modelFamily,
  parseFindings,
  parseVerdict,
  parseVote,
  pickCouncilModels,
  prepareApproach,
  recommendationOf,
  tallyVotes,
  type ApproachParticipantOutcome,
  type ApproachParticipantRequest,
  type ApproachRunHost,
  type ApproachRunTimelineItem,
} from '../src/approach-runs.js';

const AVAILABLE = [
  'openrouter/anthropic/claude-sonnet',
  'openrouter/anthropic/claude-haiku',
  'openrouter/openai/gpt-5',
  'deepseek/deepseek-chat',
  'copilot/gpt-4o',
  'mock/mock-coder',
  'mock/mock-alt',
];

function initial(pattern: ApproachRunTimelineItem['pattern']): ApproachRunTimelineItem {
  return { kind: 'approach-run', id: 'ap_test', at: '2026-12-19T12:00:00.000Z', runId: 'ap_test', pattern, state: 'running', participants: [], startedAt: '2026-12-19T12:00:00.000Z' };
}

interface HostOptions {
  models?: () => string[];
  spawn: (request: ApproachParticipantRequest, signal?: AbortSignal) => Promise<ApproachParticipantOutcome> | ApproachParticipantOutcome;
}

function fakeHost(options: HostOptions) {
  const updates: ApproachRunTimelineItem[] = [];
  const requests: ApproachParticipantRequest[] = [];
  let clock = Date.parse('2026-12-19T12:00:01.000Z');
  const host: ApproachRunHost = {
    models: options.models ?? (() => AVAILABLE),
    now: () => new Date(clock++).toISOString(),
    update: (item) => void updates.push(item),
    spawn: async (request, signal) => {
      requests.push(request);
      return options.spawn(request, signal);
    },
  };
  return { host, updates, requests };
}

const okBudget = (request: ApproachParticipantRequest, text: string): ApproachParticipantOutcome => ({
  ok: true, text, childId: `child-${request.id}`, costUsd: 0.01, tokensIn: 100, tokensOut: 40,
});

describe('prepareApproach', () => {
  it('refuses an unknown pattern and lists the native ones', () => {
    const refused = prepareApproach({ pattern: 'made-up' }, AVAILABLE);
    expect(refused).toEqual({ ok: false, error: expect.stringContaining('builder-verifier, parallel-lanes, best-of-n, council-of-models, specialist-reviewers') });
  });

  it('validates best-of-n and parallel-lanes fields and bounds', () => {
    expect(prepareApproach({ pattern: 'best-of-n', eval: 'true' }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('needs a `task`') });
    expect(prepareApproach({ pattern: 'best-of-n', task: 'do it' }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('needs an `eval` command') });
    expect(prepareApproach({ pattern: 'best-of-n', task: 'do it', eval: 'true', attempts: 1 }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('attempts must be a whole number from 2 to 3') });
    expect(prepareApproach({ pattern: 'best-of-n', task: 'do it', eval: 'true', attempts: 4 }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('attempts must be a whole number from 2 to 3') });
    expect(prepareApproach({ pattern: 'best-of-n', task: 'do it', eval: 'true', attempts: 2.5 }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('attempts must be a whole number from 2 to 3') });
    expect(prepareApproach({ pattern: 'best-of-n', task: 'do it', eval: 'true', eval_timeout: 0 }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('eval_timeout must be') });
    expect(prepareApproach({ pattern: 'best-of-n', task: 'do it', eval: 'true', eval_timeout: 601 }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('eval_timeout must be') });
    expect(prepareApproach({ pattern: 'best-of-n', task: 'do it', eval: 'true', model: 'bad/model' }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('bad/model') });
    const defaults = prepareApproach({ pattern: 'best-of-n', task: 'do it', eval: 'node check.js' }, AVAILABLE);
    expect(defaults.ok && defaults.params).toMatchObject({ attempts: 2, evalCommand: 'node check.js', evalTimeoutMs: 120_000 });
    const explicit = prepareApproach({ pattern: 'best-of-n', task: 'do it', eval: 'true', attempts: 3, eval_timeout: 1.5 }, AVAILABLE);
    expect(explicit.ok && explicit.params).toMatchObject({ attempts: 3, evalTimeoutMs: 1500 });

    expect(prepareApproach({ pattern: 'parallel-lanes', lanes: [] }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('needs 2 to 4 `lanes`') });
    expect(prepareApproach({ pattern: 'parallel-lanes', lanes: [{ name: 'one', task: 'x' }] }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('needs 2 to 4 `lanes`') });
    expect(prepareApproach({ pattern: 'parallel-lanes', lanes: [{ name: 'one', task: 'x' }, { name: 'two', task: 'y' }, { name: 'three', task: 'z' }, { name: 'four', task: 'a' }, { name: 'five', task: 'b' }] }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('needs 2 to 4 `lanes`') });
    expect(prepareApproach({ pattern: 'parallel-lanes', lanes: [{ name: '', task: 'x' }, { name: 'two', task: 'y' }] }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('lane 1 needs a short `name`') });
    expect(prepareApproach({ pattern: 'parallel-lanes', lanes: [{ name: 'one', task: '' }, { name: 'two', task: 'y' }] }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('lane "one" needs a `task`') });
    expect(prepareApproach({ pattern: 'parallel-lanes', lanes: [{ name: 'one', task: 'x' }, { name: 'One', task: 'y' }] }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('lane names must be unique') });
    const lanes = prepareApproach({ pattern: 'parallel-lanes', lanes: [{ name: 'api', task: 'build api', area: 'server', files: ['a.ts'] }, { name: 'docs', task: 'write docs' }], model: 'mock/mock-coder', effort: 'low' }, AVAILABLE);
    expect(lanes.ok && lanes.params).toMatchObject({ pattern: 'parallel-lanes', model: 'mock/mock-coder', effort: 'low', lanes: [{ name: 'api', task: 'build api', area: 'server', files: ['a.ts'] }, { name: 'docs', task: 'write docs', files: [] }] });
  });

  it('validates each pattern\'s fields and explicit models', () => {
    expect(prepareApproach({ pattern: 'builder-verifier' }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('needs `task`') });
    expect(prepareApproach({ pattern: 'specialist-reviewers', aspects: ['a', 'b', 'c', 'd', 'e', 'f'] }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('at most 5 aspects') });
    expect(prepareApproach({ pattern: 'council-of-models' }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('needs a `question`') });
    expect(prepareApproach({ pattern: 'builder-verifier', task: 'x', model: 'nope/nope' }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('not a model this session can use') });
    expect(prepareApproach({ pattern: 'council-of-models', question: 'Which?', models: ['mock/mock-coder'] }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('at least two models') });
    expect(prepareApproach({ pattern: 'council-of-models', question: 'Which?', models: ['mock/mock-coder', 'bad/model'] }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('bad/model') });
    expect(prepareApproach({ pattern: 'builder-verifier', task: 'x', effort: 'extreme' }, AVAILABLE)).toEqual({ ok: false, error: expect.stringContaining('effort must be') });
  });

  it('defaults the specialist aspects and accepts custom ones', () => {
    const defaults = prepareApproach({ pattern: 'specialist-reviewers', target: 'the new API' }, AVAILABLE);
    expect(defaults.ok && defaults.params.aspects).toEqual(Array.from(DEFAULT_ASPECTS));
    const custom = prepareApproach({ pattern: 'specialist-reviewers', target: 'the new API', aspects: ['performance'] }, AVAILABLE);
    expect(custom.ok && custom.params.aspects).toEqual(['performance']);
  });

  it('picks council models from different families by default, or the ones named', () => {
    const prepared = prepareApproach({ pattern: 'council-of-models', question: 'Which API?' }, AVAILABLE);
    expect(prepared.ok && prepared.params.models).toEqual(['openrouter/anthropic/claude-sonnet', 'openrouter/openai/gpt-5', 'deepseek/deepseek-chat']);
    const two = prepareApproach({ pattern: 'council-of-models', question: 'Which API?', count: 2 }, AVAILABLE);
    expect(two.ok && two.params.models).toEqual(['openrouter/anthropic/claude-sonnet', 'openrouter/openai/gpt-5']);
    const named = prepareApproach({ pattern: 'council-of-models', question: 'Which API?', models: ['mock/mock-alt', 'mock/mock-coder'] }, AVAILABLE);
    expect(named.ok && named.params.models).toEqual(['mock/mock-alt', 'mock/mock-coder']);
  });
});

describe('council model picking', () => {
  it('groups a model by its family (provider/org) and fills with distinct refs when one family is all there is', () => {
    expect(modelFamily('openrouter/anthropic/claude-sonnet')).toBe('openrouter:anthropic');
    expect(modelFamily('deepseek/deepseek-chat')).toBe('deepseek');
    expect(modelFamily('copilot/gpt-4o')).toBe('copilot');
    expect(pickCouncilModels(['mock/mock-coder', 'mock/mock-alt'], 3)).toEqual(['mock/mock-coder', 'mock/mock-alt']);
    expect(pickCouncilModels(['openrouter/anthropic/a', 'openrouter/anthropic/b', 'deepseek/c', 'copilot/d'], 3)).toEqual(['openrouter/anthropic/a', 'deepseek/c', 'copilot/d']);
  });
});

describe('parsers', () => {
  it('reads the verdict line and defaults to UNKNOWN', () => {
    expect(parseVerdict('...\nVERDICT: APPROVE_WITH_CHANGES')).toBe('APPROVE_WITH_CHANGES');
    expect(parseVerdict('verdict: approve')).toBe('APPROVE');
    expect(parseVerdict('VERDICT: REVISE')).toBe('REVISE');
    expect(parseVerdict('no verdict line here')).toBe('UNKNOWN');
  });

  it('parses structured findings and keeps an unstructured report as one unknown finding', () => {
    const parsed = parseFindings('security', '- [high] src/a.ts:10 — missing guard — check the input\n- [low] src/b.ts:2 — typo\nNo findings otherwise');
    expect(parsed).toEqual([
      { severity: 'high', aspect: 'security', location: 'src/a.ts:10', problem: 'missing guard', fix: 'check the input' },
      { severity: 'low', aspect: 'security', location: 'src/b.ts:2', problem: 'typo', fix: '' },
    ]);
    expect(parseFindings('ux', 'No findings.')).toEqual([]);
    expect(parseFindings('ux', 'This screen is confusing and the button is hidden')).toEqual([
      { severity: 'unknown', aspect: 'ux', location: '', problem: 'This screen is confusing and the button is hidden', fix: '' },
    ]);
  });

  it('merges duplicate findings across aspects, keeps the higher severity and orders by severity', () => {
    const merged = mergeFindings([
      { severity: 'low', aspect: 'ux', location: 'src/a.ts:10', problem: 'Missing guard', fix: '' },
      { severity: 'medium', aspect: 'edge cases', location: 'src/b.ts:4', problem: 'Null not handled', fix: 'add a check' },
      { severity: 'high', aspect: 'security', location: 'src/a.ts:10', problem: 'missing guard', fix: 'validate it' },
    ]);
    expect(merged.map((finding) => finding.severity)).toEqual(['high', 'medium']);
    expect(merged[0]).toMatchObject({ aspect: 'ux, security', location: 'src/a.ts:10', fix: 'validate it' });
    expect(merged[1]!.aspect).toBe('edge cases');
  });

  it('parses a vote, tallies winner votes and names a winner or a tie', () => {
    expect(parseVote(['A', 'B', 'C'], 'WINNER: B\nRANKING: B, A, C\nREASON: clearer plan')).toEqual({ winner: 'B', ranking: ['B', 'A', 'C'], reason: 'clearer plan' });
    expect(parseVote(['A', 'B'], 'WINNER: Z')).toBeNull();
    expect(parseVote(['A', 'B'], 'I prefer B')).toBeNull();
    const votes = [
      { voterLabel: 'Voter 1', voterModel: 'm1', ok: true, winner: 'A' },
      { voterLabel: 'Voter 2', voterModel: 'm2', ok: true, winner: 'A' },
      { voterLabel: 'Voter 3', voterModel: 'm3', ok: true, winner: 'B' },
      { voterLabel: 'Voter 4', voterModel: 'm4', ok: false },
    ];
    const tally = tallyVotes(votes, ['A', 'B', 'C']);
    expect(tally).toEqual([{ label: 'A', votes: 2 }, { label: 'B', votes: 1 }, { label: 'C', votes: 0 }]);
    expect(recommendationOf(tally)).toBe('A');
    expect(recommendationOf([{ label: 'A', votes: 1 }, { label: 'B', votes: 1 }])).toBe('Tie between A and B');
    expect(recommendationOf([{ label: 'A', votes: 0 }])).toBeUndefined();
  });
});

describe('builder-verifier run', () => {
  it('runs a fresh builder then a separate fresh verifier with the task and what the builder reported', async () => {
    const prepared = prepareApproach({ pattern: 'builder-verifier', task: 'Fix the null check in src/a.ts', files: ['src/a.ts'], model: 'mock/mock-coder', verifier_model: 'mock/mock-alt', reason: 'Clear acceptance criteria' }, AVAILABLE);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    const fake = fakeHost({
      spawn: (request) => request.role === 'builder'
        ? okBudget(request, 'BUILT: added the guard to src/a.ts; tests pass')
        : okBudget(request, '- [high] src/a.ts:12 — guard misses undefined — check both null and undefined\nVERDICT: APPROVE_WITH_CHANGES'),
    });
    const outcome = await executeApproachRun(initial('builder-verifier'), prepared.params, fake.host);
    expect(fake.requests.map((request) => request.role)).toEqual(['builder', 'verifier']);
    expect(fake.requests[0]).toMatchObject({ preset: 'developer', model: 'mock/mock-coder' });
    expect(fake.requests[0]!.prompt).toContain('Fix the null check in src/a.ts');
    expect(fake.requests[1]).toMatchObject({ preset: 'code-reviewer', model: 'mock/mock-alt' });
    const verifierPrompt = fake.requests[1]!.prompt;
    expect(verifierPrompt).toContain('Fix the null check in src/a.ts');
    expect(verifierPrompt).toContain('What the builder reported:\nBUILT: added the guard to src/a.ts; tests pass');
    expect(verifierPrompt).toContain('- src/a.ts');
    expect(verifierPrompt).not.toContain('You are the builder');
    expect(fake.requests[1]!.prompt).not.toContain('Do the task in this folder and verify your own work');
    // The run card updates live: running, builder done + verifier running, then the final result.
    expect(fake.updates[0]).toMatchObject({ state: 'running', participants: [{ id: 'builder', state: 'running' }] });
    expect(fake.updates.some((item) => item.participants.length === 2 && item.participants[1]!.state === 'running')).toBe(true);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('done');
    expect(last.participants.map((person) => person.state)).toEqual(['done', 'done']);
    expect(last.costUsd).toBeCloseTo(0.02);
    expect(last.tokensIn).toBe(200);
    expect(last.result).toMatchObject({
      pattern: 'builder-verifier', verdict: 'APPROVE_WITH_CHANGES',
      builderSummary: 'BUILT: added the guard to src/a.ts; tests pass',
    });
    expect(last.result?.verifierReport).toContain('VERDICT: APPROVE_WITH_CHANGES');
    expect(outcome.text).toContain('Verdict: APPROVE_WITH_CHANGES');
    expect(outcome.text).toContain('BUILT: added the guard');
    expect(outcome.text).toContain('Verifier report:');
  });

  it('verifies work already done directly, with no builder participant', async () => {
    const prepared = prepareApproach({ pattern: 'builder-verifier', what: 'Changed the API response to include the id', files: ['src/api.ts'], diff: '@@ -1 +1 @@\n-old\n+new' }, AVAILABLE);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    const fake = fakeHost({ spawn: (request) => okBudget(request, 'VERDICT: APPROVE') });
    const outcome = await executeApproachRun(initial('builder-verifier'), prepared.params, fake.host);
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]).toMatchObject({ role: 'verifier', preset: 'code-reviewer' });
    expect(fake.requests[0]!.prompt).toContain('Changed the API response to include the id');
    expect(fake.requests[0]!.prompt).toContain('src/api.ts');
    expect(fake.requests[0]!.prompt).toContain('Diff provided by the caller');
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('done');
    expect(last.participants.map((person) => person.id)).toEqual(['verifier']);
    expect(last.result).toMatchObject({ pattern: 'builder-verifier', verdict: 'APPROVE' });
    expect(last.result?.builderSummary).toBeUndefined();
    expect(outcome.text).toContain('Verdict: APPROVE');
  });

  it('handles a failed builder: no verifier is spawned and the run fails with what it had', async () => {
    const prepared = prepareApproach({ pattern: 'builder-verifier', task: 'Do the work' }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const fake = fakeHost({ spawn: () => ({ ok: false, text: 'builder exploded', error: 'builder exploded' }) });
    const outcome = await executeApproachRun(initial('builder-verifier'), prepared.params, fake.host);
    expect(fake.requests.map((request) => request.role)).toEqual(['builder']);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('failed');
    expect(last.error).toContain('builder exploded');
    expect(last.participants[0]).toMatchObject({ role: 'builder', state: 'failed' });
    expect(last.result).toMatchObject({ verdict: 'UNKNOWN' });
    expect(outcome.text).toContain('failed');
  });
});

describe('specialist-reviewers run', () => {
  it('runs one reviewer per aspect, merges and dedupes findings, orders by severity and keeps going when one fails', async () => {
    const prepared = prepareApproach({ pattern: 'specialist-reviewers', target: 'the new uploader', aspects: ['security', 'ux', 'performance'] }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const fake = fakeHost({
      spawn: (request) => {
        if (request.detail === 'security') return okBudget(request, '- [high] src/upload.ts:10 — unvalidated path — reject .. segments\n- [low] src/upload.ts:2 — missing doc comment');
        if (request.detail === 'ux') return okBudget(request, '- [high] src/upload.ts:10 — unvalidated path — reject .. segments\n- [medium] src/upload.ts:18 — error not shown — show it');
        return { ok: false, text: 'no response from reviewer', error: 'no response from reviewer' };
      },
    });
    const outcome = await executeApproachRun(initial('specialist-reviewers'), prepared.params, fake.host);
    expect(fake.requests.map((request) => request.detail)).toEqual(['security', 'ux', 'performance']);
    for (const request of fake.requests) {
      expect(request.preset).toBe('code-reviewer');
      expect(request.prompt).toContain(`this aspect only: ${request.detail}`);
      expect(request.prompt).toContain('the new uploader');
    }
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('done');
    expect(last.participants.map((person) => person.state)).toEqual(['done', 'done', 'failed']);
    expect(last.result?.pattern).toBe('specialist-reviewers');
    expect(last.result?.reviewers).toEqual([
      { aspect: 'security', ok: true, count: 2 },
      { aspect: 'ux', ok: true, count: 2 },
      { aspect: 'performance', ok: false, count: 0 },
    ]);
    const findings = last.result?.findings ?? [];
    expect(findings.map((finding) => finding.severity)).toEqual(['high', 'medium', 'low']);
    expect(findings[0]).toMatchObject({ aspect: 'security, ux', location: 'src/upload.ts:10', problem: 'unvalidated path' });
    expect(outcome.text).toContain('Findings (3), ordered by severity:');
    expect(outcome.text).toContain('performance: failed');
  });

  it('fails the run when every reviewer failed', async () => {
    const prepared = prepareApproach({ pattern: 'specialist-reviewers', target: 'x', aspects: ['security'] }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const fake = fakeHost({ spawn: () => ({ ok: false, text: 'down', error: 'down' }) });
    const outcome = await executeApproachRun(initial('specialist-reviewers'), prepared.params, fake.host);
    expect(fake.updates.at(-1)!.state).toBe('failed');
    expect(outcome.text).toContain('failed');
  });
});

describe('council-of-models run', () => {
  const council = () => {
    const prepared = prepareApproach({ pattern: 'council-of-models', question: 'Which sync API should we build?', context: 'Offline-first notes app' }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    return prepared.params;
  };

  it('anonymises proposals for voters (no model names), tallies the votes and keeps the real models for the result', async () => {
    let voterIndex = 0;
    const fake = fakeHost({
      spawn: (request) => {
        if (request.role === 'proposer') return okBudget(request, `Design ${request.id}: a queue-based plan`);
        voterIndex += 1;
        return okBudget(request, voterIndex === 1 ? 'WINNER: A\nRANKING: A, B, C\nREASON: simplest' : voterIndex === 2 ? 'WINNER: A\nREASON: fewer parts' : 'WINNER: B\nRANKING: B, A, C\nREASON: strongest trade-offs');
      },
    });
    const params = { ...council(), models: ['openrouter/anthropic/claude-sonnet', 'openrouter/openai/gpt-5', 'deepseek/deepseek-chat'] };
    const outcome = await executeApproachRun(initial('council-of-models'), params, fake.host);
    expect(fake.requests.map((request) => request.role)).toEqual(['proposer', 'proposer', 'proposer', 'voter', 'voter', 'voter']);
    for (const proposer of fake.requests.filter((request) => request.role === 'proposer')) {
      expect(proposer.prompt).toContain('Do not mention which model or provider you are.');
      expect(proposer.prompt).toContain('Which sync API should we build?');
      expect(proposer.prompt).toContain('Offline-first notes app');
    }
    for (const voter of fake.requests.filter((request) => request.role === 'voter')) {
      expect(voter.prompt).toContain('anonymous proposals');
      expect(voter.prompt).toContain('[A]');
      expect(voter.prompt).toContain('[C]');
      for (const reference of params.models) expect(voter.prompt).not.toContain(reference);
      expect(voter.prompt).not.toContain('claude-sonnet');
      expect(voter.prompt).not.toContain('deepseek-chat');
    }
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('done');
    expect(last.participants).toHaveLength(6);
    expect(last.participants.every((person) => person.state === 'done')).toBe(true);
    expect(last.result?.pattern).toBe('council-of-models');
    expect(last.result?.proposals?.map((proposal) => [proposal.label, proposal.model])).toEqual([
      ['A', 'openrouter/anthropic/claude-sonnet'],
      ['B', 'openrouter/openai/gpt-5'],
      ['C', 'deepseek/deepseek-chat'],
    ]);
    expect(last.result?.tally).toEqual([{ label: 'A', votes: 2 }, { label: 'B', votes: 1 }, { label: 'C', votes: 0 }]);
    expect(last.result?.recommendation).toBe('A');
    expect(last.result?.votes?.map((vote) => vote.voterModel)).toEqual(['openrouter/anthropic/claude-sonnet', 'openrouter/openai/gpt-5', 'deepseek/deepseek-chat']);
    expect(outcome.text).toContain('Anonymous vote tally: A: 2, B: 1, C: 0');
    expect(outcome.text).toContain('Recommendation: A');
    expect(outcome.text).toContain('openrouter/anthropic/claude-sonnet');
  });

  it('keeps the proposals that succeeded when a proposer fails, and records an invalid vote as not ok', async () => {
    const params = { ...council(), models: ['mock/mock-coder', 'mock/mock-alt'] };
    const fake = fakeHost({
      spawn: (request) => {
        if (request.role === 'proposer') {
          return request.model === 'mock/mock-coder'
            ? okBudget(request, 'A solid plan')
            : { ok: false, text: 'proposer crashed', error: 'proposer crashed' };
        }
        return okBudget(request, 'no clear winner, I guess B');
      },
    });
    const outcome = await executeApproachRun(initial('council-of-models'), params, fake.host);
    expect(fake.requests.map((request) => request.role)).toEqual(['proposer', 'proposer']);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('done');
    expect(last.result?.proposals?.map((proposal) => [proposal.label, proposal.model])).toEqual([['A', 'mock/mock-coder']]);
    expect(last.result?.votes).toEqual([]);
    expect(last.result?.recommendation).toBe('A');
    expect(last.participants.map((person) => person.state)).toEqual(['done', 'failed']);
    expect(outcome.text).toContain('Participants not completing: Proposer B (failed: proposer crashed)');
  });

  it('records an unparseable ballot as an invalid vote without hanging the run', async () => {
    const params = { ...council(), models: ['mock/mock-coder', 'mock/mock-alt'] };
    const fake = fakeHost({
      spawn: (request) => (request.role === 'proposer' ? okBudget(request, `Design ${request.id}`) : okBudget(request, 'I like both, hard to say')),
    });
    const outcome = await executeApproachRun(initial('council-of-models'), params, fake.host);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('done');
    expect(last.result?.votes?.every((vote) => !vote.ok)).toBe(true);
    expect(last.result?.recommendation).toMatch(/No valid votes were cast/);
    expect(outcome.text).toContain('no valid vote');
  });
});

describe('stopping a run', () => {
  it('keeps what completed, marks the rest stopped and returns the partial results', async () => {
    const controller = new AbortController();
    const prepared = prepareApproach({ pattern: 'specialist-reviewers', target: 'the change', aspects: ['security', 'ux', 'performance'] }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const fake = fakeHost({
      spawn: async (request, signal) => {
        if (request.detail === 'security') return okBudget(request, '- [high] src/a.ts:1 — hole — close it');
        if (request.detail === 'ux') {
          controller.abort();
          return { ok: false, text: '', stopped: true };
        }
        await new Promise<void>((resolve) => {
          if (signal?.aborted) resolve();
          else signal?.addEventListener('abort', () => resolve(), { once: true });
        });
        return { ok: false, text: '', stopped: true };
      },
    });
    const outcome = await executeApproachRun(initial('specialist-reviewers'), prepared.params, fake.host, controller.signal);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('stopped');
    expect(last.participants.find((person) => person.role === 'reviewer' && person.detail === 'security')?.state).toBe('done');
    expect(last.participants.some((person) => person.state === 'stopped')).toBe(true);
    expect(last.result?.findings?.length).toBeGreaterThanOrEqual(1);
    expect(outcome.text).toContain('was stopped before it finished');
    expect(outcome.text).toContain('Partial results:');
    expect(approachResultText(last)).toContain('hole');
  });
});
