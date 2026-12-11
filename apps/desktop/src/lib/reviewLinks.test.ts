import { describe, expect, it } from 'vitest';
import type { Finding } from '@howlness/protocol';
import { codeBlock, findingComment, findingQuote, githubBlobUrl, newSideLines, threadQuote, vscodeUrl } from './reviewLinks';

const review = { host: 'github.example.com', repo: 'acme/widgets' };

describe('review links', () => {
  it('pins GitHub links to the reviewed commit and keeps the line range', () => {
    expect(githubBlobUrl(review, 'abc123', 'src/a b.ts', 10, 12)).toBe('https://github.example.com/acme/widgets/blob/abc123/src/a%20b.ts#L10-L12');
    expect(githubBlobUrl(review, 'abc123', 'src/a.ts', null, 7)).toBe('https://github.example.com/acme/widgets/blob/abc123/src/a.ts#L7');
    expect(githubBlobUrl(review, 'abc123', 'src/a.ts')).toBe('https://github.example.com/acme/widgets/blob/abc123/src/a.ts');
  });

  it('has no GitHub link without a commit or a file', () => {
    expect(githubBlobUrl(review, null, 'src/a.ts', 1)).toBeNull();
    expect(githubBlobUrl(review, 'abc', '', 1)).toBeNull();
  });

  it('opens VS Code on the scope folder at the line', () => {
    expect(vscodeUrl('C:\\Users\\me\\my repo', 'src/a.ts', 12)).toBe('vscode://file/C:/Users/me/my%20repo/src/a.ts:12:1');
    expect(vscodeUrl('/home/me/repo/', 'src/a.ts')).toBe('vscode://file/home/me/repo/src/a.ts');
    expect(vscodeUrl(null, 'src/a.ts', 1)).toBeNull();
  });

  const finding = (extra: Partial<Finding>): Finding => ({ id: 'B1', severity: 'major', file: 'src/a.ts', line: 12, problem: 'Wrong.', ...extra });

  it('drafts a comment with a suggestion block when the reviewer gave the replacement', () => {
    expect(findingComment(finding({ fix: 'Use next.', suggestion: '  return next;\n' }))).toBe('Wrong.\n\nUse next.\n\n```suggestion\n  return next;\n```');
  });

  it('reads the older code field and widens the fence around backticks', () => {
    expect(findingComment(finding({ code: 'const s = `x`;' }))).toContain('```suggestion\nconst s = `x`;\n```');
    expect(findingComment(finding({ suggestion: 'const s = ```x```;' }))).toContain('````suggestion\nconst s = ```x```;\n````');
  });

  it('puts no suggestion block on a finding without a line or code', () => {
    expect(findingComment(finding({ line: null, suggestion: 'x' }))).toBe('Wrong.');
    expect(findingComment(finding({ fix: 'Do it.' }))).toBe('Wrong.\n\nDo it.');
  });

  it('reads the lines a suggestion replaces from the patch', () => {
    const patch = ['diff --git a/a.ts b/a.ts', '@@ -1,3 +1,4 @@', ' one', '-two', '+two b', '+three', ' four'].join('\n');
    expect(newSideLines(patch, 2, 3)).toEqual(['two b', 'three']);
    expect(newSideLines(patch, 4, 4)).toEqual(['four']);
    expect(newSideLines(patch, 4, 5)).toBeNull();
  });

  it('labels a code block with the language of the file', () => {
    expect(codeBlock('let a = 1;', 'src/a.ts')).toBe('```ts\nlet a = 1;\n```');
  });
});

describe('discussion quotes', () => {
  const finding: Finding = { id: 'f1', severity: 'major', file: 'src/a.ts', startLine: 3, line: 5, problem: 'Null is not handled.' };

  it('quotes the original finding alone while the comment is unedited', () => {
    const quote = findingQuote(finding, findingComment(finding), 'abcdef123456');
    expect(quote).toBe('AI finding (major) on src/a.ts:3-5 @ abcdef1:\nNull is not handled.');
  });

  it('labels both the original finding and the edited proposal', () => {
    const quote = findingQuote(finding, 'Please guard against null here.', null);
    expect(quote).toContain('AI finding (major) on src/a.ts:3-5:');
    expect(quote).toContain('My proposed review comment (edited):\nPlease guard against null here.');
  });

  it('quotes a thread with every reply and its author', () => {
    const quote = threadQuote({ path: 'b.ts', line: 9, outdated: true, body: 'Why?', replies: [{ body: 'Because.' }] }, (index) => (index ? 'Ann' : 'Bob'));
    expect(quote).toBe('GitHub review thread on b.ts:9 (outdated):\nBob: Why?\nAnn: Because.');
  });
});
