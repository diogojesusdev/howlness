import { describe, expect, it } from 'vitest';
import { keepFormatting } from './keepFormatting';

// The file as written, and what the rich-text editor makes of it (a blank line after headings, `-` bullets).
const original = [
  '# harden-auth',
  '## Why',
  'Password resets go through support.',
  '',
  '## What Changes',
  '* Add a password reset.',
  '* Lock the account.',
  '',
  '## Affected Repositories',
  '* fixture-app (single repo)',
  '',
].join('\n');
const baseline = [
  '# harden-auth',
  '',
  '## Why',
  '',
  'Password resets go through support.',
  '',
  '## What Changes',
  '',
  '- Add a password reset.',
  '- Lock the account.',
  '',
  '## Affected Repositories',
  '',
  '- fixture-app (single repo)',
].join('\n');

describe('keepFormatting', () => {
  it('returns the file untouched when nothing was edited', () => {
    expect(keepFormatting(original, baseline, baseline)).toBe(original);
  });

  it('rewrites only the stretch the user changed', () => {
    const edited = baseline.replace('Password resets go through support.', 'Password resets go through the help desk.');
    expect(keepFormatting(original, baseline, edited)).toBe(original.replace('go through support.', 'go through the help desk.'));
  });

  it('keeps the other lines as written when a line is added at the end', () => {
    const edited = `${baseline}\n- docs`;
    const result = keepFormatting(original, baseline, edited);
    expect(result.startsWith(original.split('## Affected')[0]!)).toBe(true);
    expect(result).toContain('- docs');
    expect(result).toContain('* Add a password reset.');
  });

  it('keeps CRLF line endings', () => {
    const crlf = original.replace(/\n/g, '\r\n');
    const edited = baseline.replace('Lock the account.', 'Lock the account after five tries.');
    const result = keepFormatting(crlf, baseline, edited);
    expect(result).toContain('Lock the account after five tries.\r\n');
    expect(result).toContain('* Add a password reset.\r\n');
    expect(result.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('removes a deleted line and nothing else', () => {
    const edited = baseline.replace('- Lock the account.\n', '');
    expect(keepFormatting(original, baseline, edited)).toBe(original.replace('* Lock the account.\n', ''));
  });
});

describe('keepFormatting at the end of the file', () => {
  it('keeps the final newline and adds no blank line before an edited last line', () => {
    const file = '## Affected Repositories\n- fixture-app (single repo)\n';
    const seen = '## Affected Repositories\n\n- fixture-app (single repo)';
    const edited = '## Affected Repositories\n\n- fixture-app (single repo) and docs';
    expect(keepFormatting(file, seen, edited)).toBe('## Affected Repositories\n- fixture-app (single repo) and docs\n');
  });
});
