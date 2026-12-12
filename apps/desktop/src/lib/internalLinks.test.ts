import { describe, expect, it } from 'vitest';
import { parseInternalHref, parseRefLine, parseRefs } from './internalLinks';
import { parseRich } from './rich';

describe('parseInternalHref', () => {
  it('reads file links with a line range', () => {
    expect(parseInternalHref('howlness:file/src/a.ts#L10-20')).toEqual({ kind: 'file', path: 'src/a.ts', from: 10, to: 20 });
    expect(parseInternalHref('howlness:file/src/a.ts')).toEqual({ kind: 'file', path: 'src/a.ts', from: null, to: null });
  });

  it('reads session and change links', () => {
    expect(parseInternalHref('howlness:session/abc')).toEqual({ kind: 'session', id: 'abc' });
    expect(parseInternalHref('howlness:change/add-thing')).toEqual({ kind: 'change', id: 'add-thing' });
  });

  it('refuses other schemes and paths that climb out of the folder', () => {
    expect(parseInternalHref('https://example.com')).toBeNull();
    expect(parseInternalHref('howlness:file/../secret')).toBeNull();
    expect(parseInternalHref('howlness:session/')).toBeNull();
  });
});

describe('parseRefLine', () => {
  it('parses kind, target and label', () => {
    expect(parseRefLine('file: src/a.ts:10-40 | The handler')).toEqual({
      target: { kind: 'file', path: 'src/a.ts', from: 10, to: 40 },
      label: 'The handler',
    });
    expect(parseRefLine('- session: s1')).toEqual({ target: { kind: 'session', id: 's1' }, label: 's1' });
  });

  it('skips lines that are not references', () => {
    expect(parseRefs('hello\nchange: c1 | Plan\nfile: ../x')).toHaveLength(1);
  });

  it('is a block the rich parser recognises', () => {
    const [segment] = parseRich('```howl-refs\nfile: a.ts\n```');
    expect(segment).toMatchObject({ type: 'block', block: { kind: 'refs', body: 'file: a.ts' } });
  });
});

describe('reference chips', () => {
  it('reads pr, jira and task links', () => {
    expect(parseInternalHref('howlness:pr/acme/api/21')).toEqual({ kind: 'pr', host: null, repo: 'acme/api', number: 21 });
    expect(parseInternalHref('howlness:pr/ghe.corp.com/acme/api/21')).toEqual({ kind: 'pr', host: 'ghe.corp.com', repo: 'acme/api', number: 21 });
    expect(parseInternalHref('howlness:jira/sprint-123')).toEqual({ kind: 'jira', key: 'SPRINT-123' });
    expect(parseInternalHref('howlness:task/10.3')).toEqual({ kind: 'task', change: null, id: '10.3' });
    expect(parseInternalHref('howlness:task/SPRINT-1-add-thing/10.3')).toEqual({ kind: 'task', change: 'SPRINT-1-add-thing', id: '10.3' });
    expect(parseInternalHref('howlness:jira/not-a-key')).toBeNull();
    expect(parseInternalHref('howlness:pr/acme/api/x')).toBeNull();
  });

  it('parses pr, jira and task lines of a refs block', () => {
    expect(parseRefLine('pr: acme/api#21 | The fix')).toEqual({ target: { kind: 'pr', host: null, repo: 'acme/api', number: 21 }, label: 'The fix' });
    expect(parseRefLine('pr: https://ghe.corp.com/acme/api/pull/9')?.target).toEqual({ kind: 'pr', host: 'ghe.corp.com', repo: 'acme/api', number: 9 });
    expect(parseRefLine('jira: SPRINT-5')).toEqual({ target: { kind: 'jira', key: 'SPRINT-5' }, label: 'SPRINT-5' });
    expect(parseRefLine('task: 4.2 | Wire it')?.target).toEqual({ kind: 'task', change: null, id: '4.2' });
    expect(parseRefLine('jira: nope')).toBeNull();
  });
});

describe('artifact links', () => {
  it('parses an artifact href and a refs line', () => {
    expect(parseInternalHref('howlness:artifact/a1b2')).toEqual({ kind: 'artifact', id: 'a1b2' });
    expect(parseRefLine('artifact: a1b2 | Icon concepts')).toEqual({ target: { kind: 'artifact', id: 'a1b2' }, label: 'Icon concepts' });
  });
});
