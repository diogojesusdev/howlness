import { describe, expect, it } from 'vitest';
import { expandCheckNames, formatCombinedReport, handoffPrompt, parseCombinedReport, sectionsToFix } from '@howlness/protocol';
import { builtinCheckSpecs, CHECK_ANSWER_FORMAT, executeCheckRun, initialEntries, parseCheckAnswer, parseRunChecksInput, type CheckRunHost, type CheckRunItem, type CheckSpawnOutcome, type CheckSpec } from '../src/checks/index.js';
import { createCustomTools, type ToolHost } from '../src/pi/tools.js';

const answer = (lines: string[]) => lines.join('\n');

describe('parseCheckAnswer', () => {
  it('reads the status block: findings with place, problem and fix, severities mapped to three', () => {
    const parsed = parseCheckAnswer(answer([
      'I read the diff and ran the tests.',
      '',
      '**STATUS:** FINDINGS',
      'SUMMARY: Two problems in the login flow.',
      'FINDINGS:',
      '- [critical] src/auth.ts:42 — the token is compared with == — fix: use a constant-time compare',
      '- [minor] `src/ui/login.svelte:10` — label is not sentence case',
      '1. [Major] src/db.ts:7: query built from input — fix: bind the parameter',
      'VERDICT: REVISE',
      'NOT VERIFIED: nothing',
    ]));
    expect(parsed.status).toBe('findings');
    expect(parsed.summary).toBe('Two problems in the login flow.');
    expect(parsed.verdict).toBe('REVISE');
    expect(parsed.notVerified).toBe('');
    expect(parsed.findings).toEqual([
      { severity: 'high', location: 'src/auth.ts:42', problem: 'the token is compared with ==', fix: 'use a constant-time compare' },
      { severity: 'low', location: 'src/ui/login.svelte:10', problem: 'label is not sentence case', fix: '' },
      { severity: 'medium', location: 'src/db.ts:7', problem: 'query built from input', fix: 'bind the parameter' },
    ]);
  });

  it('reads the last block, not the format the check echoed earlier, and lets listed findings beat a PASS', () => {
    const parsed = parseCheckAnswer(`${CHECK_ANSWER_FORMAT}\n\nWork...\nSTATUS: PASS\nSUMMARY: fine\n- [low] a.ts:1 — nit — fix: rename`);
    expect(parsed.status).toBe('findings');
    expect(parsed.summary).toBe('fine');
    expect(parsed.findings).toHaveLength(1);
  });

  it('says unknown for an answer without a block, and fail when the check could not run', () => {
    expect(parseCheckAnswer('Looks good to me.').status).toBe('unknown');
    const failed = parseCheckAnswer('STATUS: FAIL\nSUMMARY: npm install fails offline.\nNOT VERIFIED: everything');
    expect(failed).toMatchObject({ status: 'fail', summary: 'npm install fails offline.', notVerified: 'everything', findings: [] });
  });
});

describe('parseCheckAnswer status line', () => {
  it.each([
    ['PASS (0 failed tests)', 'pass'],
    ['PASS — no findings', 'pass'],
    ['FINDINGS (2 tests fail)', 'findings'],
    ['**FAIL** — the build does not pass', 'fail'],
  ])('reads the first word of "%s"', (line, status) => {
    expect(parseCheckAnswer(`STATUS: ${line}\nSUMMARY: x`).status).toBe(status);
  });
});

describe('parseCheckAnswer on the format alone', () => {
  it('never reads the repeated template as a pass', () => {
    expect(parseCheckAnswer(CHECK_ANSWER_FORMAT).status).toBe('unknown');
    expect(parseCheckAnswer(`STATUS: PASS\nSUMMARY: fine\n\n${CHECK_ANSWER_FORMAT}`).status).toBe('pass');
  });
});

describe('parseCombinedReport', () => {
  it('keeps a raw answer with its own headings inside its section', () => {
    const base = { icon: '', summary: '', verdict: null, findings: [], notVerified: '' };
    const report = formatCombinedReport({
      label: 'x', provenance: [], at: 'now',
      sections: [
        { ...base, id: 'code-review', name: 'Code review', status: 'unknown', raw: 'Intro\n\n## Details\n\nthe important part' },
        { ...base, id: 'code-quality', name: 'Code quality', status: 'pass' },
      ],
    });
    const parsed = parseCombinedReport(report)!;
    expect(parsed.sections.map((section) => section.id)).toEqual(['code-review', 'code-quality']);
    expect(parsed.sections[0]!.body).toContain('the important part');
  });
});

describe('built-in checks', () => {
  it('maps ids, names and the legacy merged name to the catalog, in catalog order, with the answer format in every prompt', () => {
    const { checks, unknown } = builtinCheckSpecs(['Code security', 'Code Review', 'sonar'], { target: 'uncommitted changes', notes: 'The user asked, verbatim: "check it"' });
    expect(checks.map((check) => check.id)).toEqual(['code-review', 'code-quality', 'code-security']);
    expect(unknown).toEqual(['sonar']);
    for (const check of checks) {
      expect(check.prompt).toContain('What to check: uncommitted changes.');
      expect(check.prompt).toContain('The user asked, verbatim: "check it"');
      expect(check.prompt).toContain('STATUS: PASS | FINDINGS | FAIL');
      expect(check.prompt).toContain('Do not edit');
    }
    expect(checks[2]!.prompt).toMatch(/OWASP/);
    expect(expandCheckNames(['Code review & quality', 'Code review'])).toEqual(['Code quality', 'Code review']);
  });

  it('takes the checks as a list or a comma-separated string', () => {
    expect(parseRunChecksInput({ checks: 'code-review, code-security,code-review', files: ['a.ts', ''], target: ' main ' }))
      .toEqual({ checks: ['code-review', 'code-security'], files: ['a.ts'], target: 'main' });
    expect(parseRunChecksInput(null).checks).toEqual([]);
  });
});

const spec = (id: string): CheckSpec => ({ id, name: id, icon: '', prompt: `run ${id}` });

function harness(
  spawn: (check: CheckSpec, signal: AbortSignal, onStart: (id: string) => void) => Promise<CheckSpawnOutcome>,
  save?: (report: string) => Promise<{ artifactId?: string; where: string } | null>,
) {
  const updates: CheckRunItem[] = [];
  const saved: string[] = [];
  const host: CheckRunHost = {
    now: () => '2026-07-01T10:00:00.000Z',
    update: (item) => void updates.push(item),
    spawn,
    wait: async () => undefined,
  };
  const run = (checks: CheckSpec[], signal = new AbortController().signal) => executeCheckRun(
    { kind: 'check-run', id: 'ck_1', at: 'x', runId: 'ck_1', label: 'branch main', state: 'running', checks: initialEntries(checks), startedAt: 'x' },
    { label: 'branch main', checks, provenance: ['repo @ abc123'], save: async (report) => {
      saved.push(report);
      return save ? save(report) : { artifactId: 'a1', where: 'artifact a1' };
    } },
    host,
    signal,
  );
  return { run, updates, saved };
}

describe('executeCheckRun', () => {
  it('runs at most three checks at once, then folds every answer into one report with a section per check', async () => {
    let running = 0;
    let peak = 0;
    const { run, updates, saved } = harness(async (check, _signal, onStart) => {
      running += 1;
      peak = Math.max(peak, running);
      onStart(`child-${check.id}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      if (check.id === 'b') return { ok: false, text: 'The sub-agent failed.', childId: 'child-b', costUsd: 0.5 };
      return { ok: true, text: check.id === 'a' ? 'STATUS: FINDINGS\nSUMMARY: one\n- [high] x.ts:1 — bad — fix: good' : 'STATUS: PASS\nSUMMARY: clean', childId: `child-${check.id}`, costUsd: 0.25 };
    });
    const outcome = await run(['a', 'b', 'c', 'd'].map(spec));
    expect(peak).toBe(3);
    expect(outcome.item.state).toBe('done');
    expect(outcome.item.costUsd).toBeCloseTo(1.25);
    expect(outcome.item.report).toEqual({ artifactId: 'a1' });
    expect(outcome.item.checks.map((entry) => [entry.id, entry.state, entry.status])).toEqual([
      ['a', 'done', 'findings'], ['b', 'failed', 'error'], ['c', 'done', 'pass'], ['d', 'done', 'pass'],
    ]);
    expect(updates.some((item) => item.checks.find((entry) => entry.id === 'a')?.state === 'running')).toBe(true);
    expect(saved).toHaveLength(1);
    const report = parseCombinedReport(saved[0]!)!;
    expect(report.title).toBe('branch main');
    expect(report.sections.map((section) => [section.id, section.status, section.counts.high])).toEqual([['a', 'findings', 1], ['b', 'error', 0], ['c', 'pass', 0], ['d', 'pass', 0]]);
    expect(outcome.text).toContain('saved as artifact a1');
    expect(outcome.text).toContain('- a: findings (1 high, 0 medium, 0 low)');
  });

  it('waits and asks again when the session has no free sub-agent slot', async () => {
    let calls = 0;
    const { run } = harness(async () => {
      calls += 1;
      return calls === 1 ? { ok: false, text: 'Too many', busy: true } : { ok: true, text: 'STATUS: PASS\nSUMMARY: ok', childId: 'c1' };
    });
    const outcome = await run([spec('a')]);
    expect(calls).toBe(2);
    expect(outcome.sections[0]!.status).toBe('pass');
  });

  it('stops: what had not started is marked stopped, and the report still comes out', async () => {
    const controller = new AbortController();
    const { run, saved } = harness(async (check) => {
      if (check.id === 'a') {
        controller.abort();
        return { ok: false, text: 'The sub-agent was stopped before it finished.', childId: 'c1', stopped: true };
      }
      return { ok: false, text: 'not started', busy: true };
    });
    const outcome = await run([spec('a'), spec('b'), spec('c'), spec('d')], controller.signal);
    expect(outcome.item.state).toBe('stopped');
    expect(outcome.sections.every((section) => section.status === 'stopped')).toBe(true);
    expect(saved).toHaveLength(1);
  });

  it('keeps the complete report in the run record if saving it fails', async () => {
    const { run } = harness(async (_check, _signal, onStart) => {
      onStart('child-a');
      return { ok: true, text: 'STATUS: PASS\nSUMMARY: clean', childId: 'child-a' };
    }, async () => {
      throw new Error('disk full');
    });
    const outcome = await run([spec('a')]);
    expect(outcome.item.reportText).toBe(outcome.report);
    expect(outcome.item.error).toContain('The report could not be saved: disk full');
  });
});

describe('checks MCP tools', () => {
  it('returns a run id first and exposes a status tool for the final report', async () => {
    const host: ToolHost = {
      askUser: async () => ({ text: '', images: [] }),
      askSecret: async () => ({ text: '' }),
      suggestNextSteps: () => undefined,
      linkSessions: () => undefined,
      spawnSubagent: async () => ({ childId: 'child', ok: true, text: '' }),
      runChecks: async () => 'Checks run ck_1 started.',
      checkRunStatus: (runId) => `Checks run ${runId} is done.\n\nComplete report`,
    };
    const tools = createCustomTools(host);
    const start = tools.find((tool) => tool.name === 'run_checks')!;
    const status = tools.find((tool) => tool.name === 'check_run_status')!;
    expect(start.description).toContain('run id immediately');
    expect(status.parameters.required).toEqual(['runId']);
    const started = await start.execute('call', { checks: ['code-review'] });
    expect(JSON.stringify(started)).toContain('ck_1');
    const result = await status.execute('call', { runId: 'ck_1' });
    expect(JSON.stringify(result)).toContain('Complete report');
  });
});

describe('combined report', () => {
  const report = formatCombinedReport({
    label: 'add-login', provenance: ['app @ abc + 1 uncommitted file, branch feat'], at: '2026-07-01T10:00:00Z',
    sections: [
      { id: 'code-security', name: 'Code security', icon: '🛡️', status: 'findings', summary: 'One hole.', verdict: null, notVerified: 'the deployed config',
        findings: [{ severity: 'low', location: 'a.ts:2', problem: 'weak', fix: 'harden' }, { severity: 'high', location: 'a.ts:1', problem: 'SQL built from input', fix: 'bind it' }] },
      { id: 'code-review', name: 'Code review', icon: '🔍', status: 'pass', summary: 'Fine.', verdict: 'APPROVE', notVerified: '', findings: [] },
      { id: 'e2e-validation', name: 'E2E Validation', icon: '🧪', status: 'unknown', summary: '', verdict: null, notVerified: '', findings: [], raw: 'It worked I think' },
    ],
  });

  it('round-trips: sections, icons, counts, findings sorted by severity, verdict and what was not verified', () => {
    const parsed = parseCombinedReport(report)!;
    expect(parsed.title).toBe('add-login');
    const [security, review, e2e] = parsed.sections;
    expect(security).toMatchObject({ id: 'code-security', name: 'Code security', icon: '🛡️', status: 'findings', counts: { high: 1, medium: 0, low: 1 }, summary: 'One hole.', notVerified: 'the deployed config' });
    expect(security!.findings.map((finding) => finding.problem)).toEqual(['SQL built from input', 'weak']);
    expect(review).toMatchObject({ status: 'pass', verdict: 'APPROVE', findings: [] });
    expect(e2e!.body).toContain('It worked I think');
    expect(report).toContain('| 🛡️ Code security | Findings | 1 | 0 | 1 |');
    expect(parseCombinedReport('# Code review\n\nSome older single report')).toBeNull();
  });

  it('hands over only the picked categories, numbered, with the judge-first instructions', () => {
    const parsed = parseCombinedReport(report)!;
    expect(sectionsToFix(parsed).map((section) => section.id)).toEqual(['code-security']);
    const prompt = handoffPrompt({ report: parsed, categories: ['code-security'], where: 'openspec/changes/add-login/reviews/checks-1.md' });
    expect(prompt).toContain('full report: openspec/changes/add-login/reviews/checks-1.md');
    expect(prompt).toContain('Verify it against the real code first');
    expect(prompt).toContain('Skip false positives');
    expect(prompt).toContain('1. **[high]** `a.ts:1` — SQL built from input — fix: bind it');
    expect(prompt).not.toContain('Code review');
  });
});
