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
    const [segment] = parseRich('```mai-refs\nfile: a.ts\n```');
    expect(segment).toMatchObject({ type: 'block', block: { kind: 'refs', body: 'file: a.ts' } });
  });
});

describe('artifact links', () => {
  it('parses an artifact href and a refs line', () => {
    expect(parseInternalHref('howlness:artifact/a1b2')).toEqual({ kind: 'artifact', id: 'a1b2' });
    expect(parseRefLine('artifact: a1b2 | Icon concepts')).toEqual({ target: { kind: 'artifact', id: 'a1b2' }, label: 'Icon concepts' });
  });
});
