import { describe, expect, it } from 'vitest';
import { githubHtml } from './markdown';

describe('githubHtml', () => {
  it('turns a bot badge into its alt text', () => {
    const badge = '<a><picture><source media="(prefers-color-scheme: dark)" srcset="https://x/d.svg"><img align="top" alt="Medium" title="Medium" src="https://x/l.svg"></picture></a>';
    expect(githubHtml(badge)).toBe('<a target="_blank" rel="noreferrer noopener"><span class="hl-img-alt">Medium</span></a>');
  });
  it('drops HTML comments, including an unclosed one', () => {
    expect(githubHtml('<!-- WizScan-1-ScanResult -->')).toBe('');
    expect(githubHtml('<!-- open')).toBe('');
  });
  it('opens links outside the app, unless they already say where', () => {
    expect(githubHtml('<a href="https://x" >')).toBe('<a href="https://x"  target="_blank" rel="noreferrer noopener">');
    expect(githubHtml('<a href="https://x" target="_self">')).toBe('<a href="https://x" target="_self">');
  });
  it('escapes alt text and keeps other tags for the sanitiser', () => {
    expect(githubHtml('<img alt="A & B">')).toBe('<span class="hl-img-alt">A &amp; B</span>');
    expect(githubHtml('<details><summary>More</summary>')).toBe('<details><summary>More</summary>');
  });
});
