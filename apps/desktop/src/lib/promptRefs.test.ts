import { describe, expect, it } from 'vitest';
import { refToken } from '@howlness/protocol';
import { applyRef, chipRemoval, dropAttachmentRefs, insertToken, linkSessionIds, mentionedAttachments, narrowQuery, triggerAt } from './promptRefs';

describe('pasted session ids', () => {
  const known = '9580f093-ae4f-4f7c-8415-3a73ee328e3c';
  const isSession = (id: string) => id === known;

  it('turns a known session id into a session reference and leaves everything else alone', () => {
    const other = '11111111-2222-3333-4444-555555555555';
    expect(linkSessionIds(`after ${known} and ${other}`, isSession)).toBe(`after ${refToken({ kind: 'session', id: known })} and ${other}`);
    expect(linkSessionIds(`x${known}`, isSession)).toBe(`x${known}`);
    const token = refToken({ kind: 'session', id: known });
    expect(linkSessionIds(`${token} ${known.toUpperCase()}`, isSession)).toBe(`${token} ${token}`);
  });

  it('takes a pasted session link whole, so no prefix is left in front of the reference', () => {
    const token = refToken({ kind: 'session', id: known });
    expect(linkSessionIds(`see howlness://session/${known} now`, isSession)).toBe(`see ${token} now`);
    expect(linkSessionIds(`howlness:session/${known}`, isSession)).toBe(token);
    expect(linkSessionIds(`HOWLNESS://SESSION/${known.toUpperCase()}`, isSession)).toBe(token);
    const other = 'howlness://session/11111111-2222-3333-4444-555555555555';
    expect(linkSessionIds(other, isSession)).toBe(other);
  });
});

describe('where the menu opens', () => {
  it('opens on a slash that starts a word, and filters with what follows it', () => {
    expect(triggerAt('/', 1)).toEqual({ kind: 'slash', start: 0, end: 1, query: '' });
    expect(triggerAt('look at /comp', 13)).toEqual({ kind: 'slash', start: 8, end: 13, query: 'comp' });
    expect(triggerAt('a\n/x', 4)).toEqual({ kind: 'slash', start: 2, end: 4, query: 'x' });
    // A slash in the middle of a word, a URL or a path is not a menu.
    expect(triggerAt('https://exa', 11)).toBeNull();
    expect(triggerAt('src/comp', 8)).toMatchObject({ kind: 'word' });
  });

  it('narrows to a group with its name: /files foo, /branches main', () => {
    expect(narrowQuery('files foo')).toEqual({ query: 'foo', groups: ['files'] });
    expect(narrowQuery('branch  feat')).toEqual({ query: 'feat', groups: ['scm'] });
    expect(narrowQuery('openspec ')).toEqual({ query: '', groups: ['openspec'] });
    expect(narrowQuery('secret ')).toEqual({ query: '', groups: ['secrets'] });
    expect(narrowQuery('secrets deploy')).toEqual({ query: 'deploy', groups: ['secrets'] });
    expect(narrowQuery('env GITHUB')).toEqual({ query: 'GITHUB', groups: ['secrets'] });
    expect(narrowQuery('plain words')).toEqual({ query: 'plain words' });
    expect(triggerAt('/files foo', 10)).toEqual({ kind: 'slash', start: 0, end: 10, query: 'foo', groups: ['files'] });
  });

  it('does not open in the middle of the text being edited, or inside a reference', () => {
    expect(triggerAt('/comp and more', 5)).toMatchObject({ kind: 'slash', query: 'comp' });
    expect(triggerAt('/comp and more', 3)).toBeNull();
    const text = `see ${refToken({ kind: 'file', id: 'a/b.ts' })} now`;
    expect(triggerAt(text, 10)).toBeNull();
    expect(triggerAt(text, 6)).toBeNull();
  });

  it('suggests quietly only for a word of three characters or more at the caret', () => {
    expect(triggerAt('open comp', 9)).toEqual({ kind: 'word', start: 5, end: 9, query: 'comp' });
    expect(triggerAt('open co', 7)).toBeNull();
    expect(triggerAt('open comp', 8)).toBeNull();
    expect(triggerAt('open comp ', 10)).toBeNull();
    expect(triggerAt('open src/lib/comp', 17)).toEqual({ kind: 'word', start: 5, end: 17, query: 'src/lib/comp' });
  });
});

describe('putting a reference into the text', () => {
  it('replaces the typed slash query and leaves the caret after the token', () => {
    const ref = { kind: 'file' as const, id: 'src/a.ts' };
    const out = applyRef('read /a please', { start: 5, end: 7 }, ref);
    expect(out.text).toBe(`read ${refToken(ref)} please`);
    expect(out.caret).toBe(5 + refToken(ref).length);
    expect(applyRef('read /a', { start: 5, end: 7 }, ref).text).toBe(`read ${refToken(ref)} `);
  });

  it('inserts an attachment token at the caret with spaces only where needed', () => {
    const token = refToken({ kind: 'att', id: '1' });
    expect(insertToken('bullet one', 10, token)).toEqual({ text: `bullet one ${token} `, caret: 10 + 1 + token.length + 1 });
    expect(insertToken('', 0, token)).toEqual({ text: `${token} `, caret: token.length + 1 });
    expect(insertToken('ab cd', 3, token).text).toBe(`ab ${token} cd`);
    expect(insertToken('ab\ncd', 3, token).text).toBe(`ab\n${token} cd`);
    const two = insertToken(`x ${token}`, 2 + token.length, refToken({ kind: 'att', id: '2' }));
    expect(two.text).toBe(`x ${token}${refToken({ kind: 'att', id: '2' })} `);
  });
});

describe('attachments in the text', () => {
  it('lists the numbers a prompt mentions and drops a removed attachment\'s references', () => {
    const one = refToken({ kind: 'att', id: '1' });
    const two = refToken({ kind: 'att', id: '2' });
    const text = `a ${one} b ${two} c ${one}`;
    expect(mentionedAttachments(text)).toEqual([1, 2]);
    expect(dropAttachmentRefs(text, 1)).toBe(`a b ${two} c `);
    expect(dropAttachmentRefs('plain', 1)).toBe('plain');
  });
});

describe('removing a chip', () => {
  const token = refToken({ kind: 'att', id: '1' });
  const at = `see ${token} here`;
  const start = at.indexOf(token);
  const range = (text: string, from: number, to: number) => {
    const span = chipRemoval(text, from, to);
    return text.slice(0, span.start) + text.slice(span.end);
  };

  it('takes the token out and leaves one space where it sat', () => {
    expect(range(at, start, start + token.length)).toBe('see here');
    expect(range(`${token} please`, 0, token.length)).toBe('please');
    expect(range(`see ${token}`, 4, 4 + token.length)).toBe('see');
    expect(range(token, 0, token.length)).toBe('');
  });

  it('leaves the spaces and punctuation it is not responsible for alone', () => {
    expect(range(`see${token} here`, 3, 3 + token.length)).toBe('see here');
    expect(range(`look at ${token}.`, 8, 8 + token.length)).toBe('look at .');
  });
});
