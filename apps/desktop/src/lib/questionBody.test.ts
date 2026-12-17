import { describe, expect, it } from 'vitest';
import { splitQuestionBody } from './questionBody';

describe('splitQuestionBody', () => {
  it('keeps a standalone Markdown question intact', () => {
    expect(splitQuestionBody('Which **direction** should I choose?')).toEqual({
      body: '', ask: 'Which **direction** should I choose?',
    });
  });

  it('separates the final ask from a combined Markdown body', () => {
    const body = 'Three directions: 1. **Howl mark:** bold. 2. **Moon call:** a crescent. 3. **Agent links:** cleaner.';
    expect(splitQuestionBody(`${body} Which **direction** should I develop?`)).toEqual({
      body, ask: 'Which **direction** should I develop?',
    });
  });

  it('preserves lists and paragraphs before a separately formatted ask', () => {
    const body = 'Some context.\n\n- **One**\n- Two';
    expect(splitQuestionBody(`${body}\n\n**Which option?**`)).toEqual({
      body, ask: '**Which option?**',
    });
  });

  it('does not split inside links or inline code', () => {
    const ask = 'Use [this guide](https://example.com/a?b=1) or `a. b`?';
    expect(splitQuestionBody(`Context.\n\n${ask}`)).toEqual({ body: 'Context.', ask });
  });

  it('keeps a question wrapped after an abbreviation as one question', () => {
    const ask = [
      'Should pinned next steps read GitHub themselves when no recent repo report exists (e.g.',
      'a stage session ending its turn with no report read)?',
    ].join('\n');
    expect(splitQuestionBody(ask)).toEqual({ body: '', ask });
  });

  it('does not treat a mid-sentence line break or abbreviation as the final question', () => {
    for (const ask of [
      'Should this stay one question\nwhen the sentence continues?',
      'Pick a language, e.g. TypeScript or Go?',
      'Pick a language, e.g.\nTypeScript or Go?',
    ]) {
      expect(splitQuestionBody(ask)).toEqual({ body: '', ask });
    }
  });

  it('still separates the final question after a finished sentence on the next line', () => {
    expect(splitQuestionBody('I checked the repo.\nWhich approach should I take?')).toEqual({
      body: 'I checked the repo.', ask: 'Which approach should I take?',
    });
    expect(splitQuestionBody('We use tools (e.g. GitHub). Which option?')).toEqual({
      body: 'We use tools (e.g. GitHub).', ask: 'Which option?',
    });
  });

  it('leaves non-question bodies and trailing code or lists intact', () => {
    for (const ask of ['Choose an option.', 'Context.\n\n```text\nWhich option?\n```', '- Which option?']) {
      expect(splitQuestionBody(ask)).toEqual({ body: '', ask });
    }
  });
});
