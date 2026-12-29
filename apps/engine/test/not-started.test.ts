import { describe, expect, it } from 'vitest';
import { notStartedMessage } from '../src/github.js';

describe('a check GitHub never started', () => {
  it('is told apart from one that ran and failed, in GitHub’s own words', () => {
    const billing = 'The job was not started because recent account payments have failed or your spending limit needs to be increased.';
    expect(notStartedMessage(JSON.stringify([{ message: billing }]))).toBe(billing);
    expect(notStartedMessage(JSON.stringify([{ message: 'Process completed with exit code 1.' }]))).toBeNull();
    expect(notStartedMessage('not json')).toBeNull();
  });
});
