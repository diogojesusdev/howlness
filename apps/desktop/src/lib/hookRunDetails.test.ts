import { describe, expect, it } from 'vitest';
import { formatHookPrompt, hookOutcome, hookResponse } from './hookRunDetails';

describe('hook run details', () => {
  it('removes the machine decision but keeps the human response', () => {
    expect(hookResponse('The diff is focused.\n\n```json\n{"decision":"none","reason":"OK"}\n```')).toBe('The diff is focused.');
    expect(hookResponse('The diff is focused.\n{"decision":"deny","reason":"No"}')).toBe('The diff is focused.');
    expect(hookResponse('{"decision":"none","reason":"OK"}')).toBe('');
  });

  it('preserves and indents other JSON in the response and prompt', () => {
    expect(hookResponse('```json\n{"file":"a","items":[1,2]}\n```')).toBe('```json\n{\n  "file": "a",\n  "items": [\n    1,\n    2\n  ]\n}\n```');
    expect(formatHookPrompt('{"a":{"b":1}}')).toBe('{\n  "a": {\n    "b": 1\n  }\n}');
    expect(formatHookPrompt('Input:\n```json\n{"a":1}\n```')).toBe('Input:\n```json\n{\n  "a": 1\n}\n```');
    expect(formatHookPrompt('plain prompt')).toBe('plain prompt');
  });

  it('does not present a stopped hook or exhausted retry as a successful pass', () => {
    expect(hookOutcome('nothing').label).toBe('Completed · no action');
    expect(hookOutcome('nothing', 'stopped').tone).toBe('warn');
    expect(hookOutcome('nothing', 'redo limit reached (2)').tone).toBe('warn');
    expect(hookOutcome('failed').tone).toBe('err');
  });
});
