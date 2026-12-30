import { describe, expect, it } from 'vitest';
import { BUILTIN_PRESETS, WORKSPACE_MASTER_PROMPT } from '../src/config.js';

describe('built-in presets', () => {
  it('limit no tool: only the hidden read-only and checker presets and the Workspace Master (no file writes, background commands or browser, ADR-0084) have a tool list', () => {
    const limited = BUILTIN_PRESETS.filter((preset) => preset.tools?.length || preset.excludeTools?.length).map((preset) => preset.id);
    expect(limited.sort()).toEqual(['checker', 'read-only', 'workspace-master']);
    expect(BUILTIN_PRESETS.find((preset) => preset.id === 'read-only')?.hidden).toBe(true);
    // The parallel checks (ADR-0090) report and never fix: no file tools, but the shell for tests and linters.
    const checker = BUILTIN_PRESETS.find((preset) => preset.id === 'checker');
    expect(checker?.hidden).toBe(true);
    expect(checker?.excludeTools).toEqual(expect.arrayContaining(['edit', 'write', 'delete', 'move']));
    expect(checker?.excludeTools).not.toContain('bash');
    expect(BUILTIN_PRESETS.find((preset) => preset.id === 'explorer')?.tools).toBeUndefined();
  });

  it('tells the Workspace Master to delegate the work: read-only exploration for itself, every change to a session, with a brief', () => {
    const prompt = BUILTIN_PRESETS.find((preset) => preset.id === 'workspace-master')?.systemPromptAppend ?? '';
    expect(prompt).toBe(WORKSPACE_MASTER_PROMPT);
    // Its own work.
    expect(prompt).toContain('You do not do the work');
    expect(prompt).toContain('fast and read-only');
    // What belongs to a session.
    for (const change of ['editing or writing files', 'committing', 'pushing', 'opening a pull request', 'landing']) expect(prompt).toContain(change);
    expect(prompt).toContain('belongs to a session, never to you');
    // The procedure: reuse a session, else start one, chosen for the job, with a brief that stands alone.
    expect(prompt).toContain('message_session');
    expect(prompt).toContain('start_session');
    for (const choice of ['developer for implementation', 'skills', 'model and effort', 'mode', 'approvals', 'worktree']) expect(prompt).toContain(choice);
    expect(prompt).toContain('stands on its own');
    expect(prompt).toContain('definition of done');
    expect(prompt).toContain('End your turn');
    // Phase 4: the brief carries the user's words verbatim, quoted and attributed, plus the parent's instruction and
    // any attachments/references the worker cannot see; the same rule covers every delegation tool.
    for (const phrase of ['verbatim', 'quoted and attributed', 'not a paraphrase', 'parent session', 'attachments', 'file references', 'message_session', 'start_session', 'task']) {
      expect(prompt, phrase).toContain(phrase);
    }
    expect(prompt).toContain('The same rule applies to the briefs you write for start_session and the messages you send with message_session or task');
    // Small self-contained work goes to a sub-agent; an OpenSpec stage never does (ADR-0113).
    expect(prompt).toContain('Small, self-contained work in your own folder');
    expect(prompt).toContain('sub-agent with task');
    expect(prompt).toContain('adds no row to the rail');
    expect(prompt).toContain('An OpenSpec stage is never a task or a start_session');
    expect(prompt).not.toContain('Use task or wait_for_session only when you need the answer inside this turn');
    // The rules it already had.
    for (const rule of ['one session per turn', 'Rename'.toLowerCase(), 'link_sessions', 'howlness:', 'NO_REPLY']) expect(prompt.toLowerCase()).toContain(rule.toLowerCase());
    // It never tells the session to make the change itself.
    expect(prompt).not.toContain('smallest correct');
    expect(prompt).not.toMatch(/\b(implement and verify|verify it here)\b/);
    expect(prompt.split('\n').length).toBeGreaterThan(8);
  });
});
