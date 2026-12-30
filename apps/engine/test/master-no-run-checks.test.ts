import { describe, expect, it } from 'vitest';
import { BUILTIN_PRESETS, MASTERS_NEVER_RUN_CHECKS, WORKSPACE_MASTER_PROMPT } from '../src/config.js';
import { MASTER_EXCLUDED_TOOLS, UI_TOOLS, masterShellDenial, presetToolDenial } from '../src/policy.js';
import { LEAD_DELEGATION_GUIDANCE } from '../src/prompts.js';
import { normalizeNextSteps } from '../src/next-steps.js';

const shell = (command: string) => masterShellDenial('bash', { command });

describe('a Master never runs checks itself (ADR-0084)', () => {
  it('is told so in the preset prompt, beside the positive rule, and the delegation guidance has no loophole for it', () => {
    expect(WORKSPACE_MASTER_PROMPT).toContain(MASTERS_NEVER_RUN_CHECKS);
    for (const phrase of ['tests or test suites', 'E2E or Playwright', 'linters', 'type checks', 'builds', 'browser or UI checks', 'even when the run is read-only', 'a clicked next-step button', 'openspec_run_stage', 'message_session', 'start_session']) {
      expect(MASTERS_NEVER_RUN_CHECKS, phrase).toContain(phrase);
    }
    expect(LEAD_DELEGATION_GUIDANCE).toContain('never a lookup');
    expect(LEAD_DELEGATION_GUIDANCE).toContain('even when the user asked for their results');
  });

  it('keeps the Master off file writes, background commands and the browser, and keeps its shell', () => {
    const preset = BUILTIN_PRESETS.find((item) => item.id === 'workspace-master')!;
    expect(preset.excludeTools).toBe(MASTER_EXCLUDED_TOOLS);
    for (const tool of ['edit', 'write', 'apply_patch', 'multiedit', 'patch', 'delete', 'move', 'start_command', 'read_command', 'stop_command', ...UI_TOOLS]) {
      expect(preset.excludeTools, tool).toContain(tool);
    }
    for (const tool of ['bash', 'read', 'grep', 'find', 'ls', 'suggest_next_steps', 'message_session', 'start_session', 'task', 'openspec_run_stage', 'web_fetch']) {
      expect(preset.excludeTools, tool).not.toContain(tool);
    }
    // PI gets task from the preset's absent tool list and excludeTools; Copilot's MCP path is checked in copilot-subagent-task.test.ts.
    expect(preset.delegate).toBe(true);
    expect(preset.tools).toBeUndefined();
    expect(presetToolDenial(preset, 'task')).toBeNull();
    // The Copilot CLI has the file tools anyway: they are refused whatever the approval mode, while the shell is not.
    for (const tool of ['edit', 'delete', 'move']) expect(presetToolDenial(preset, tool), tool).toMatch(/does not change files/);
    expect(presetToolDenial(preset, 'bash')).toBeNull();
  });

  it('refuses test, check, build and dev-server runs in the shell', () => {
    for (const command of [
      'npx playwright test e2e/smoke.spec.ts',
      'npx --yes playwright test',
      'npm test',
      'npm run test:unit',
      'npm run verify',
      'npm run e2e -- --grep desk',
      'npm run build',
      'npm run lint',
      'npm run dev:fake',
      'npm ci',
      'npm install',
      'pnpm test',
      'pnpm run check',
      'pnpm lint',
      'yarn build',
      'yarn',
      'bun run dev',
      'vitest run',
      'node_modules/.bin/vitest run src',
      'npx vitest run',
      'npx jest',
      'npx tsc --noEmit',
      'npx svelte-check',
      'npx eslint .',
      'npx cypress run',
      'node node_modules/vitest/vitest.mjs run',
      'pytest -q',
      'python -m pytest tests',
      'mocha',
      'mvn test',
      './mvnw verify',
      'gradle build',
      '.\\gradlew.bat test',
      'cargo test',
      'cargo clippy',
      'go test ./...',
      'go build',
      'dotnet test',
      'dotnet build',
      'cd apps/desktop && npx playwright test',
      'rtk npm test',
      'rtk proxy npx vitest',
      'CI=1 npm test',
      'git status; npm test',
      'bash -c "npm test"',
      'powershell -NoProfile -Command "npx playwright test"',
      'cmd /c npm run build',
      'echo done | npx vitest',
      '$env:HOWLNESS_NODE=1; npm run test:unit',
    ]) {
      expect(shell(command), command).toMatch(/does not run tests/);
    }
    expect(shell('npm test')).toContain('openspec_run_stage');
    expect(shell('npm test')).toContain('message_session');
    expect(shell('npm test')).toContain('start_session');
  });

  it('keeps the fast read-only commands a Master relies on, and never reads quoted text as a command', () => {
    for (const command of [
      'git log --oneline -5',
      'git status',
      'git diff --stat main...HEAD',
      'git show HEAD~1',
      'git branch --show-current',
      'git rev-parse HEAD',
      'git log --grep vitest',
      'git commit -m "run npm test and playwright first"',
      'rtk git status',
      'rtk git log -3',
      'gh pr view 12 --json state',
      'gh pr checks 12',
      'gh pr list --state open',
      'openspec status --change add-x',
      'openspec validate add-x',
      'node scripts/worktree.mjs list',
      'node scripts/worktree.mjs land-status',
      'rg playwright apps',
      'rg "npm test" docs',
      'grep -rn vitest package.json',
      'ls apps/desktop/e2e',
      'cat vitest.config.ts',
      'cat package.json | rg "\\"test\\""',
      'echo "npx playwright test"',
      'Get-Content .\\playwright.config.ts',
      'Select-String -Path package.json -Pattern vitest',
      'npm ls --depth 0',
      'npm view left-pad version',
      'curl -s http://127.0.0.1:8788/health',
      'cargo --version',
      'go version',
      'python --version',
    ]) {
      expect(shell(command), command).toBeNull();
    }
    expect(masterShellDenial('read', { path: 'package.json' })).toBeNull();
    expect(masterShellDenial('bash', {})).toBeNull();
  });
});

describe('a Master next-step button never has the Master run checks itself', () => {
  const lead = { lead: true };
  const first = (steps: unknown[]) => normalizeNextSteps(steps, lead);

  it('drops a send_prompt that has the Master run, verify or tick, and a run_check, with a pointer to the delegating actions', () => {
    for (const prompt of [
      'Continue OpenSpec Apply verification for sprint-127452. Investigate and run the pending UI E2E checks, preserving all worktrees.',
      'Run the tests and report the failures',
      'Verify the result',
      'Mark the tasks complete once the Playwright run passes',
    ]) {
      const { steps, errors } = first([{ label: 'Go on', action: { kind: 'send_prompt', prompt } }]);
      expect(steps, prompt).toEqual([]);
      expect(errors[0], prompt).toContain('openspec_apply');
      expect(errors[0], prompt).toContain('send_message');
    }
    const check = first([{ label: 'Run the tests', action: { kind: 'run_check', check: 'test' } }]);
    expect(check.steps).toEqual([]);
    expect(check.errors[0]).toContain('openspec_code_quality');
  });

  it('keeps the delegating buttons and a send_prompt that asks for no run, and leaves regular sessions alone', () => {
    const { steps, errors } = first([
      { label: 'Start Apply', action: { kind: 'openspec_apply' } },
      { label: 'Code quality', action: { kind: 'openspec_code_quality' } },
      { label: 'Tell Apply', action: { kind: 'send_message', session_id: 's1', text: 'Run the E2E checks and report.' } },
      { label: 'Handle the comments', action: { kind: 'send_prompt', prompt: 'Read the review comments. Delegate it to the Apply session; do not run tests yourself.' } },
    ]);
    expect(errors).toEqual([]);
    expect(steps.map((step) => step.action?.kind)).toEqual(['openspec_apply', 'openspec_code_quality', 'send_message', 'send_prompt']);
    const regular = normalizeNextSteps([{ label: 'Run the tests', action: { kind: 'run_check', check: 'test' } }]);
    expect(regular.errors).toEqual([]);
    expect(regular.steps).toHaveLength(1);
  });
});
