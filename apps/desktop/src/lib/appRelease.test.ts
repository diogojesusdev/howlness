import { describe, expect, it } from 'vitest';
import type { AppRelease } from '@howlness/protocol';
import { shownVersion } from './appRelease';

const latest = (version: string): AppRelease => ({
  version, tag: `v${version}`, name: `howlness v${version}`, notes: 'Notes', url: `https://github.com/diogojesusdev/howlness/releases/tag/v${version}`, publishedAt: null,
});

describe('shownVersion', () => {
  it('uses a published payload version as the engine gives it, without waiting for GitHub', () => {
    expect(shownVersion({ version: '0.1.252' }, null)).toBe('0.1.252');
    expect(shownVersion({ version: '0.1.252', devBuild: false }, latest('0.1.253'))).toBe('0.1.252');
  });

  it('shows the latest published release on a source checkout, and nothing while it is being read', () => {
    expect(shownVersion({ version: '0.1.0', devBuild: true }, latest('0.1.252'))).toBe('0.1.252');
    expect(shownVersion({ version: '0.1.0', devBuild: true }, null)).toBe('');
  });

  it('falls back to the checkout placeholder when GitHub could not be read, and has no version without a state', () => {
    expect(shownVersion({ version: '0.1.0', devBuild: true }, null, true)).toBe('0.1.0');
    expect(shownVersion(null, latest('0.1.252'))).toBe('');
  });
});
