import { describe, expect, it } from 'vitest';
import { answeredChoiceLabels, choiceText, composeAnswer } from './askAnswer';

const choices = [{ label: 'Tests' }, { label: 'Docs' }, { label: 'Changelog' }];

describe('composeAnswer', () => {
  it('is the typed text when nothing is ticked', () => {
    expect(composeAnswer({ choices, picks: [], edits: {}, text: ' my own ' })).toBe('my own');
  });

  it('is the choice text for one choice, and the choice then the note when there is one', () => {
    expect(composeAnswer({ choices, picks: [1], edits: {}, text: '' })).toBe('Docs');
    expect(composeAnswer({ choices, picks: [1], edits: {}, text: 'but short' })).toBe('Docs\n\nbut short');
  });

  it('lists several choices in the order of the options, then the note', () => {
    expect(composeAnswer({ choices, picks: [2, 0], edits: {}, text: 'in that order' })).toBe('- Tests\n- Changelog\n\nin that order');
  });

  it('sends the reworded text of an edited choice', () => {
    expect(composeAnswer({ choices, picks: [0, 1], edits: { 1: 'Docs for the CLI only' }, text: '' })).toBe('- Tests\n- Docs for the CLI only');
    expect(choiceText(choices, { 1: '  ' }, 1)).toBe('Docs');
  });

  it('ignores picks that are not options and duplicates', () => {
    expect(composeAnswer({ choices, picks: [7, 0, 0], edits: {}, text: '' })).toBe('Tests');
  });
});

describe('answeredChoiceLabels', () => {
  it('reads the choice labels out of a single or list-shaped answer, leaving the note alone', () => {
    expect([...answeredChoiceLabels('Docs')]).toEqual(['Docs']);
    expect([...answeredChoiceLabels('- Tests\n- Changelog\n\nin that order')]).toEqual(['Tests', 'Changelog', 'in that order']);
    expect([...answeredChoiceLabels('')]).toEqual([]);
    expect([...answeredChoiceLabels(null)]).toEqual([]);
  });
});
