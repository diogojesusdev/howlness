import { describe, expect, it } from 'vitest';
import {
  affectedStrategyDescription,
  affectedStrategyLabel,
  effectiveReviewStrategy,
  initialReviewStrategy,
  reviewButtonState,
  reviewSubmitLabel,
} from './reviewSetup';

const OLD = '4b168b7aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const NEW = '191839aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

describe('the AI code review button', () => {
  it('is the quiet start button when the pull request is up to date', () => {
    const state = reviewButtonState({ affected: 0, invalidated: 0, moved: false, reviewedSha: NEW, headSha: NEW });
    expect(state).toEqual({
      label: 'AI code review',
      icon: 'scan-search',
      tone: 'normal',
      title: 'Start an AI code review: choose depth, persona, model and effort',
      showAffectedStrategy: false,
    });
  });

  it('carries the updated warning when only new commits arrived', () => {
    const state = reviewButtonState({ affected: 0, invalidated: 0, moved: true, reviewedSha: OLD, headSha: NEW });
    expect(state.label).toBe('Updated 4b168b7 → 191839a');
    expect(state.tone).toBe('warn');
    expect(state.icon).toBe('triangle-alert');
    expect(state.showAffectedStrategy).toBe(false);
    expect(state.title).toContain('new commits since its last AI review (4b168b7 → 191839a)');
  });

  it('carries the affected warning when findings or comments changed', () => {
    const state = reviewButtonState({ affected: 4, invalidated: 4, moved: true, reviewedSha: OLD, headSha: NEW });
    expect(state.label).toBe('Re-review affected (4)');
    expect(state.tone).toBe('warn');
    expect(state.icon).toBe('triangle-alert');
    expect(state.showAffectedStrategy).toBe(true);
    expect(state.title).toBe('The pull request moved on (4b168b7 → 191839a). 4 items are affected (4 code changed). Choose how to re-review them at the current head.');
  });

  it('does not call it moved when items are affected but no completed review moved', () => {
    const state = reviewButtonState({ affected: 2, invalidated: 0, moved: false, reviewedSha: NEW, headSha: NEW });
    expect(state.label).toBe('Re-review affected (2)');
    expect(state.title).toBe('2 items are affected. Choose how to re-review them at the current head.');
  });

  it('reads naturally for one affected item and handles missing commits', () => {
    const single = reviewButtonState({ affected: 1, invalidated: 1, moved: false });
    expect(single.label).toBe('Re-review affected (1)');
    expect(single.title).toBe('1 item is affected (1 code changed). Choose how to re-review them at the current head.');
    const moved = reviewButtonState({ affected: 0, invalidated: 0, moved: true, reviewedSha: null, headSha: null });
    expect(moved.label).toBe('Updated ? → ?');
  });
});

describe('the review setup strategies', () => {
  it('opens on the affected strategy when items are affected, keeping the last depth otherwise', () => {
    expect(initialReviewStrategy(4, 'complex')).toBe('affected');
    expect(initialReviewStrategy(4, 'single')).toBe('affected');
    expect(initialReviewStrategy(0, 'complex')).toBe('complex');
    expect(initialReviewStrategy(0, 'single')).toBe('single');
    expect(initialReviewStrategy(0, 'affected')).toBe('single');
  });

  it('falls back to a full single review if the affected option disappears', () => {
    expect(effectiveReviewStrategy('affected', 0)).toBe('single');
    expect(effectiveReviewStrategy('affected', 2)).toBe('affected');
    expect(effectiveReviewStrategy('complex', 0)).toBe('complex');
  });

  it('names the submit button after the chosen strategy', () => {
    expect(reviewSubmitLabel('affected', 4)).toBe('Re-review affected (4)');
    expect(reviewSubmitLabel('single', 4)).toBe('Start review');
    expect(reviewSubmitLabel('complex', 4)).toBe('Start review');
  });

  it('describes the affected strategy with its counts', () => {
    expect(affectedStrategyLabel(4)).toBe('Re-review affected (4)');
    expect(affectedStrategyDescription(4, 4)).toBe('One reviewer looks again at only the 4 affected items, at the current head (4 code changed). Keeps the rest of the review.');
    expect(affectedStrategyDescription(1, 0)).toBe('One reviewer looks again at only the 1 affected item, at the current head. Keeps the rest of the review.');
  });
});
