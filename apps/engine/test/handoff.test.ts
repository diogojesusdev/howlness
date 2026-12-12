import { describe, expect, it } from 'vitest';
import type { SessionPlan, TimelineItem } from '@howlness/protocol';
import {
  fallbackSummary,
  filesTouched,
  HANDOFF_SECTIONS,
  HANDOFF_SYSTEM,
  handoffMaterial,
  handoffPrompt,
  type HandoffSource,
} from '../src/handoff.js';

const at = '2026-12-12T10:00:00.000Z';
const items: TimelineItem[] = [
  { kind: 'user', id: 'u1', at, text: 'Add a retry to the uploader' },
  { kind: 'tool', id: 't1', at, callId: 'c1', name: 'read', title: 'read', args: { path: 'src/upload.ts' }, resultText: 'export …', ok: true },
  { kind: 'tool', id: 't2', at, callId: 'c2', name: 'edit', title: 'edit', args: { path: 'src/upload.ts' }, resultText: 'ok', ok: true },
  { kind: 'tool', id: 't3', at, callId: 'c3', name: 'write', title: 'write', args: { path: 'test/upload.test.ts' }, resultText: 'ok', ok: true },
  { kind: 'tool', id: 't4', at, callId: 'c4', name: 'edit', title: 'edit', args: { path: 'src/broken.ts' }, resultText: 'no match', ok: false },
  { kind: 'tool', id: 't5', at, callId: 'c5', name: 'edit', title: 'edit', args: { path: 'src/upload.ts' }, resultText: 'ok', ok: true },
  {
    kind: 'question', id: 'q1', at,
    question: { id: 'q1', question: 'Should the retry back off exponentially?', createdAt: at } as never,
  },
  { kind: 'assistant', id: 'a1', at, text: 'The retry is in place; the tests still need a flaky-network case.' },
];
const plan: SessionPlan = {
  goal: { objective: 'Uploads survive a dropped connection', status: 'active', doneWhen: 'tests pass' } as SessionPlan['goal'],
  todos: [
    { id: '1', content: 'Add retry', status: 'completed' },
    { id: '2', content: 'Test a flaky network', status: 'pending' },
  ] as SessionPlan['todos'],
};
const source: HandoffSource = {
  id: 'old-session-id',
  title: 'Uploader retry',
  backend: 'openrouter',
  model: 'anthropic/claude-sonnet-5.5',
  cwd: 'C:/repo',
  branch: 'howl/uploader',
  items,
  plan,
  artifacts: 'art_1 · Retry design — why exponential',
};

describe('hand-off summary', () => {
  it('lists the files the tools wrote, once each, skipping reads and failed edits', () => {
    expect(filesTouched(items)).toEqual(['src/upload.ts', 'test/upload.test.ts']);
  });

  it('asks the model for the six sections in order', () => {
    expect(HANDOFF_SECTIONS).toEqual(['Goal', 'What was done', 'Decisions', 'Files touched', 'Open questions', 'Next steps']);
    let last = -1;
    for (const section of HANDOFF_SECTIONS) {
      const index = HANDOFF_SYSTEM.indexOf(`- ${section}`);
      expect(index).toBeGreaterThan(last);
      last = index;
    }
  });

  it('gives the summariser the session, its plan, artifacts, files and transcript', () => {
    const material = handoffMaterial(source);
    expect(material).toContain('Session "Uploader retry" (old-session-id), backend openrouter, model anthropic/claude-sonnet-5.5.');
    expect(material).toContain('Folder: C:/repo (branch howl/uploader)');
    expect(material).toContain('Goal (active): Uploads survive a dropped connection');
    expect(material).toContain('art_1 · Retry design');
    expect(material).toMatch(/<files_written_by_tools>\nsrc\/upload\.ts\ntest\/upload\.test\.ts\n<\/files_written_by_tools>/);
    expect(material).toContain('user: Add a retry to the uploader');
    expect(material).toContain('assistant: The retry is in place');
    expect(material).not.toMatch(/\n\n\n/);
  });

  it('assembles the same sections without a model', () => {
    const summary = fallbackSummary(source);
    const headings = summary.split('\n').filter((line) => line.startsWith('## ')).map((line) => line.slice(3));
    expect(headings).toEqual([...HANDOFF_SECTIONS]);
    expect(summary).toContain('Uploads survive a dropped connection (done when: tests pass)');
    expect(summary).toContain('- Add retry');
    expect(summary).toContain('- src/upload.ts');
    expect(summary).toContain('- Should the retry back off exponentially?');
    expect(summary).toContain('- Test a flaky network');
  });

  it('falls back to the first message for the goal and says None for empty sections', () => {
    const summary = fallbackSummary({ ...source, plan: { goal: null, todos: [] }, items: [items[0]!] });
    expect(summary).toContain('## Goal\nAdd a retry to the uploader');
    expect(summary).toContain('## Files touched\nNone.');
    expect(summary).toContain('## Open questions\nNone.');
  });

  it('wraps the summary in a handoff block and points the new agent at read_session', () => {
    const prompt = handoffPrompt({
      from: { id: 'old-session-id', title: 'Uploader retry', backend: 'openrouter', model: 'anthropic/claude-sonnet-5.5' },
      to: { backend: 'copilot', model: 'copilot/gpt-5' },
      summary: '## Goal\nShip it\n',
      summarisedBy: 'anthropic/claude-sonnet-5.5',
    });
    expect(prompt.startsWith('<handoff from="old-session-id">\n')).toBe(true);
    expect(prompt).toContain('It now runs on copilot / copilot/gpt-5, in the same folder.');
    expect(prompt).toContain('Summary written by anthropic/claude-sonnet-5.5:\n\n## Goal\nShip it\n</handoff>');
    expect(prompt).toContain('read_session with id old-session-id');
    expect(prompt.indexOf('</handoff>')).toBeLessThan(prompt.indexOf('read_session'));
  });

  it('says when howlness assembled the summary itself', () => {
    const prompt = handoffPrompt({
      from: { id: 'x', title: 'T', backend: 'copilot', model: null },
      to: { backend: 'openrouter', model: null },
      summary: 'S',
      summarisedBy: null,
    });
    expect(prompt).toContain('ran on copilot / unknown model');
    expect(prompt).toContain('Summary assembled by howlness from the session (no model wrote it):');
  });
});
