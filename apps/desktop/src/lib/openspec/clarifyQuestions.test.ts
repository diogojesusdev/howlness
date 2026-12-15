import { describe, expect, it } from 'vitest';
import { clarifyQuestions } from './clarifyQuestions';

describe('clarifyQuestions', () => {
  it('keeps the exact complete pairs from the Clarify template, including multiline answers', () => {
    expect(clarifyQuestions([
      '## Input',
      '**Q1:** This is only pasted input.',
      '**A1:** Not a clarification.',
      '## Clarifying Q&A',
      '<!-- Record the actual questions and answers. -->',
      '**Q1:** Which packages should be finalized?',
      '**A1:** Only selected packages.',
      '',
      '- Keep drafts editable.',
      '**Q2:** Should a notification be sent?',
      '**A2:** No.',
      '## Open decisions',
      '**Q3:** What else?',
      '**A3:** Decide later.',
    ].join('\r\n'))).toEqual([
      { question: 'Which packages should be finalized?', answer: 'Only selected packages.\n\n- Keep drafts editable.' },
      { question: 'Should a notification be sent?', answer: 'No.' },
    ]);
  });

  it('does not count placeholders, a missing answer, or an answer with the wrong number', () => {
    expect(clarifyQuestions([
      '## Clarifying Q&A',
      '**Q1:**',
      '**A1:**',
      '**Q2:** Who approves?',
      '**A2:** <!-- Pending -->',
      '**Q3:** Who reviews?',
      '**A4:** The release team.',
      '**Q5:** When does it ship?',
    ].join('\n'))).toEqual([]);
  });

  it('does not mistake a pasted Markdown example for the change’s Q&A', () => {
    expect(clarifyQuestions([
      '## Input',
      '```md',
      '## Clarifying Q&A',
      '**Q1:** Example?',
      '**A1:** Example.',
      '```',
      '## Clarifying Questions',
      '### Question 1: What should ship?',
      '**Answer 1:** Only the selected packages.',
    ].join('\n'))).toEqual([
      { question: 'What should ship?', answer: 'Only the selected packages.' },
    ]);
  });
});
