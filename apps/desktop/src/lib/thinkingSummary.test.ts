import { describe, expect, it } from 'vitest';
import { thinkingGist } from './thinkingSummary';

describe('thinkingGist', () => {
  it('names the latest heading and counts the steps', () => {
    const text = '**Analyzing the diff**\n\nLooking at it.\n\n**Pushing the branch**\n\nNow push.';
    expect(thinkingGist(text)).toEqual({ title: 'Pushing the branch', steps: 2 });
  });

  it('falls back to the first words when there is no heading', () => {
    expect(thinkingGist('I should check the log first.')).toEqual({ title: 'I should check the log first.', steps: 0 });
    expect(thinkingGist('x'.repeat(200)).title).toHaveLength(81);
  });

  it('ignores bold inside a sentence', () => {
    expect(thinkingGist('Use **rtk** here.').steps).toBe(0);
  });

  it('is empty for empty text', () => {
    expect(thinkingGist('')).toEqual({ title: '', steps: 0 });
  });
});
