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

  it('leaves non-question bodies and trailing code or lists intact', () => {
    for (const ask of ['Choose an option.', 'Context.\n\n```text\nWhich option?\n```', '- Which option?']) {
      expect(splitQuestionBody(ask)).toEqual({ body: '', ask });
    }
  });
});
