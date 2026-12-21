import { describe, expect, it } from 'vitest';
import { findTask, parseReview, parseTaskItems, parseTasks, summarize } from '../../src/features/openspec/parse.js';

// Ported from the legacy tool test/openspec.test.js (PR discovery dropped); the
// stage model is now Propose → Apply → Archive with schema-ordered artifacts.

const TDD = ['clarify', 'proposal', 'specs', 'design', 'review', 'test-plan', 'tasks', 'verify'];
const DEFAULT = ['proposal', 'specs', 'design', 'tasks'];

describe('parseTasks', () => {
  it('counts checked and unchecked boxes only', () => {
    const md = ['# Tasks', '## 1. Backend', '- [x] 1.1 done', '- [ ] 1.2 open', '  * [X] nested done', 'Plain text [x] is not a task', '- [ ] 1.3 open'].join('\n');
    expect(parseTasks(md)).toEqual({ done: 2, total: 4 });
    expect(parseTasks('')).toEqual({ done: 0, total: 0 });
  });
});

describe('parseTaskItems', () => {
  it('keeps the order, sections, nesting and line numbers of tasks.md', () => {
    const md = ['# Tasks', '## 1. Backend', '- [x] 1.1 done', '- [ ] 1.2 open', '  * [X] nested done', 'Plain [x] text', '## 2. UI', '- [ ] 2.1 open'].join('\n');
    const list = parseTaskItems(md);
    expect([list.done, list.total]).toEqual([2, 4]);
    expect(list.items.map((item) => [item.line, item.done, item.depth, item.section])).toEqual([
      [3, true, 0, '1. Backend'], [4, false, 0, '1. Backend'], [5, true, 1, '1. Backend'], [8, false, 0, '2. UI'],
    ]);
    expect(list.items[1]!.text).toBe('1.2 open');
    expect(parseTaskItems('')).toEqual({ items: [], done: 0, total: 0 });
  });

  it('reads CRLF files and tab indentation', () => {
    const list = parseTaskItems('## A\r\n- [ ] one\r\n\t- [x] two\r\n');
    expect(list.items.map((item) => [item.text, item.depth, item.done])).toEqual([['one', 0, false], ['two', 2, true]]);
  });
});

describe('findTask', () => {
  it('finds a task by the number written in its text, then by section and position', () => {
    const numbered = parseTaskItems('## 10. Verify\n- [ ] 10.1 Run tests\n- [x] **10.3** Write verify.md\n- [ ] 11.1 Other').items;
    expect(findTask(numbered, '10.3')?.text).toBe('**10.3** Write verify.md');
    expect(findTask(numbered, '10.2')).toBeNull();
    expect(findTask(numbered, '99.9')).toBeNull();
    expect(findTask(numbered, 'abc')).toBeNull();
    const plain = parseTaskItems('## 2. UI\n- [ ] one\n- [ ] two\n  - [ ] nested').items;
    expect(findTask(plain, '2.2')?.text).toBe('two');
    expect(findTask(plain, '2.3')).toBeNull();
  });
});

describe('parseReview', () => {
  it('reads the canonical VERDICT and CHANGES_APPLIED lines, the last one winning', () => {
    const review = (verdict: string, applied = 'n/a') => parseReview(`## Verdict\n\n<!-- VERDICT: <VALUE> -->\n\nVERDICT: ${verdict}\n\nCHANGES_APPLIED: ${applied}\n`);
    expect(review('APPROVE')).toEqual({ verdict: 'APPROVE', changesApplied: 'n/a', passed: true });
    expect(review('APPROVE_WITH_CHANGES', 'yes').passed).toBe(true);
    expect(review('APPROVE_WITH_CHANGES', 'no').passed).toBe(false);
    expect(review('REVISE', 'n/a').passed).toBe(false);
    expect(review('APPROVE', 'not applicable').changesApplied).toBe('n/a');
    expect(parseReview('VERDICT: <VALUE>\nCHANGES_APPLIED: <VALUE>')).toEqual({ verdict: null, changesApplied: null, passed: false });
    expect(parseReview('**VERDICT:** `approve_with_changes`\n**CHANGES_APPLIED:** yes').passed).toBe(true);
    expect(parseReview('VERDICT: APPROVE_WITH_CHANGES\nCHANGES_APPLIED: yes\n\nVERDICT (round 3): REVISE').passed).toBe(false);
    expect(parseReview('VERDICT: REVISE\nVERDICT (round 3): APPROVE — no new findings.').passed).toBe(true);
    expect(parseReview('The VERDICT: APPROVE would be wrong here').verdict).toBeNull();
    expect(parseReview('')).toEqual({ verdict: null, changesApplied: null, passed: false });
  });
});

describe('summarize', () => {
  it('labels Propose by the furthest artifact written, in schema order', () => {
    expect(summarize({ present: [], artifacts: TDD }).label).toBe('Started');
    expect(summarize({ present: ['clarify'], artifacts: TDD }).label).toBe('Clarifying');
    expect(summarize({ present: ['clarify', 'proposal'], artifacts: TDD }).label).toBe('Proposal');
    const design = summarize({ present: ['clarify', 'proposal', 'specs', 'design'], artifacts: TDD });
    expect([design.step, design.stepIndex, design.label]).toEqual(['Propose', 0, 'Design']);
    expect(summarize({ present: ['proposal', 'test-plan'], artifacts: TDD }).label).toBe('Test plan');
    expect(summarize({ present: ['proposal', 'custom-thing'], artifacts: ['proposal', 'custom-thing', 'tasks'] }).label).toBe('Custom thing');
  });

  it('shows the review verdict only when the schema has a review and review.md exists', () => {
    expect(summarize({ present: ['proposal'], artifacts: TDD }).review).toBeNull();
    expect(summarize({ present: ['review'], artifacts: TDD }).review).toEqual({ verdict: null, changesApplied: null, passed: false });
    expect(summarize({ present: ['review'], artifacts: TDD }).label).toBe('In review');
    expect(summarize({ present: ['review'], review: { verdict: 'APPROVE', changesApplied: null, passed: true }, artifacts: TDD }).label).toBe('Reviewed');
    expect(summarize({ present: ['review'], artifacts: DEFAULT }).review).toBeNull();
  });

  it('moves to Apply with tasks.md and follows the task progress', () => {
    expect(summarize({ present: ['proposal', 'tasks'], tasks: { done: 0, total: 5 }, artifacts: TDD }).label).toBe('Ready to apply');
    const applying = summarize({ present: ['proposal', 'tasks'], tasks: { done: 2, total: 5 }, artifacts: TDD });
    expect([applying.step, applying.label]).toEqual(['Apply', 'Applying']);
    expect(applying.files.find((file) => file.id === 'tasks')).toEqual({ id: 'tasks', present: true, done: 2, total: 5 });
    expect(summarize({ present: ['tasks'], tasks: { done: 5, total: 5 }, artifacts: TDD }).label).toBe('Ready to verify');
    expect(summarize({ present: ['tasks'], tasks: { done: 5, total: 5 }, artifacts: DEFAULT }).label).toBe('Ready to archive');
    expect(summarize({ present: ['tasks', 'verify'], tasks: { done: 5, total: 5 }, artifacts: TDD }).label).toBe('Verifying');
  });

  it('an archived change is at Archive and done', () => {
    const archived = summarize({ archived: true });
    expect([archived.step, archived.stepIndex, archived.label, archived.allDone]).toEqual(['Archive', 2, 'Archived', true]);
  });

  it('defaults to the legacy tool\'s artifact order', () => {
    expect(summarize({ present: ['clarify', 'proposal', 'design'] }).label).toBe('Design');
  });
});
