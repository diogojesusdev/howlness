import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string): string => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');

describe('Clarify bubble label', () => {
  it('shows the Clarify label with its count in the OpenSpec Overview header and Propose detail', () => {
    const column = read('ChangeGraphColumn.svelte');
    expect((column.match(/Clarify · \{questions\.length\}/g) ?? []).length).toBe(2);
    expect((column.match(/aria-label=\{`Clarify questions and answers \(\$\{questions\.length\}\)`\}/g) ?? []).length).toBe(2);
    expect(column).toContain('class="ws-action-bubble ws-qa-bubble ws-stage-qa cg-qa-top" aria-pressed={qaOpen}');
    expect(column).toContain('<Icon name="message-circle-question" size={12} /> Clarify · {questions.length}</button>');
  });

  it('shows the Clarify label with its count in the OpenSpec progress column', () => {
    const progress = read('ChangeProgress.svelte');
    expect(progress).toContain('aria-label={`Clarify questions and answers (${qaCount})`}');
    expect(progress).toContain('<Icon name="message-circle-question" size={12} /> Clarify · {qaCount}</button>');
    expect(progress).toContain('onclick={onQa}');
  });
});
