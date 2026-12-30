import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sessionCreateBody, type SessionCreatePicks } from './sessionCreate';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const picks: SessionCreatePicks = {
  presetId: 'workspace-master',
  model: 'openrouter/mock-coder',
  thinking: 'high',
  contextLimit: 200_000,
  contextTier: 'long_context',
  mode: 'autopilot',
  skills: ['openspec'],
  approvals: 'all',
};
const base = { picks, backend: 'openrouter', quotes: undefined, sessionId: 'new-1', draftChange: null, draftMcp: null, inheritPicks: true };

describe('the session create body', () => {
  it('lets a composer session inherit the viewed session picks when the payload names none', () => {
    const body = sessionCreateBody({ ...base, payload: { prompt: 'hi', title: 'Hi' } });
    expect(body).toMatchObject({
      prompt: 'hi', title: 'Hi', sessionId: 'new-1',
      presetId: 'workspace-master', model: 'openrouter/mock-coder', thinking: 'high', contextLimit: 200_000,
      mode: 'autopilot', skills: ['openspec'], approvals: 'all',
    });
    expect(body.contextTier).toBeUndefined();
    expect(body.launchedBy).toBeUndefined();
  });

  it('lets the payload override the picks, and uses contextTier on the Copilot backend', () => {
    const body = sessionCreateBody({
      ...base, backend: 'copilot', draftChange: { change: 'proj-1', stage: null }, draftMcp: ['kubernetes'],
      payload: { prompt: 'hi', presetId: 'developer', model: 'copilot/gpt-4o', skills: ['git'], worktree: true },
    });
    expect(body).toMatchObject({
      presetId: 'developer', model: 'copilot/gpt-4o', contextTier: 'long_context', skills: ['git'], worktree: true,
      openspec: { change: 'proj-1', stage: null }, mcp: ['kubernetes'],
    });
    expect(body.contextLimit).toBeUndefined();
    // An OpenRouter model ref is never sent to Copilot: nothing goes, the engine's default fills in.
    expect(sessionCreateBody({ ...base, backend: 'copilot', payload: { prompt: 'hi' } }).model).toBeNull();
  });

  it('carries what a cost review may read, only for the draft that was opened for it', () => {
    const draftCostReview = { level: 'workspace' as const, backend: 'openrouter' as const, scopeId: 'w', from: 1, to: 2 };
    expect(sessionCreateBody({ ...base, draftCostReview, payload: { prompt: 'hi' } }).costReview).toEqual(draftCostReview);
    expect(sessionCreateBody({ ...base, payload: { prompt: 'hi' } }).costReview).toBeUndefined();
    expect(sessionCreateBody({ ...base, draftCostReview, inheritPicks: false, payload: { prompt: 'hi' } }).costReview).toBeUndefined();
  });

  it('starts a Next Steps session launched by its proposer with none of the workspace-master picks', () => {
    const body = sessionCreateBody({
      ...base, inheritPicks: false, launchedBy: 'wm-1',
      draftChange: { change: 'proj-1', stage: null }, draftMcp: ['kubernetes'],
      payload: { prompt: 'Redesign the rail', title: 'Rail redesign', worktree: true },
    });
    expect(body).toMatchObject({
      prompt: 'Redesign the rail', title: 'Rail redesign', worktree: true, sessionId: 'new-1', launchedBy: 'wm-1',
    });
    for (const key of ['presetId', 'model', 'thinking', 'contextLimit', 'contextTier', 'mode', 'skills', 'approvals', 'openspec', 'mcp']) {
      expect(body[key], key).toBeUndefined();
    }
  });

  it('keeps only the preset and model a Next Steps step itself names', () => {
    const body = sessionCreateBody({
      ...base, inheritPicks: false, launchedBy: 'wm-1',
      payload: { prompt: 'Explore', presetId: 'explorer', model: 'mock-alt' },
    });
    expect(body).toMatchObject({ presetId: 'explorer', model: 'mock-alt', launchedBy: 'wm-1' });
    for (const key of ['thinking', 'contextLimit', 'contextTier', 'mode', 'skills', 'approvals', 'openspec', 'mcp']) {
      expect(body[key], key).toBeUndefined();
    }
  });

  it('is wired: the store builds the body through sessionCreateBody and Next Steps passes launchedBy with no picks', () => {
    const store = read('./store.svelte.ts');
    expect(store).toContain('sessionCreateBody({');
    expect(store).toContain('inheritPicks');
    expect(store).toContain('launchedBy: options.launchedBy ?? null');
    expect(read('./components/NextSteps.svelte')).toContain('await startNextSession(store, effect, step.label);');
  });
});
