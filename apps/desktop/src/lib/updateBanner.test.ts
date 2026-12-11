import { describe, expect, it } from 'vitest';
import type { DesktopUpdateStatus } from '@howlness/protocol';
import { updateBannerText } from './updateBanner';

const status = (overrides: Partial<DesktopUpdateStatus> = {}): DesktopUpdateStatus => ({
  managed: true, current: '0.1.4', pending: '0.1.5', heldBack: null, lastError: null, launcherOutdated: null, ...overrides,
});

describe('updateBannerText', () => {
  it('offers a pending version without a warning when nothing is running', () => {
    expect(updateBannerText(status(), 0, null)).toEqual({ title: 'Update ready: howlness 0.1.5', warning: null });
  });

  it('names the running sessions a restart would stop', () => {
    expect(updateBannerText(status(), 1, null)?.warning).toContain('1 running session.');
    expect(updateBannerText(status(), 3, null)?.warning).toContain('3 running sessions');
  });

  it('stays quiet when there is nothing to offer', () => {
    expect(updateBannerText(null, 0, null)).toBeNull();
    expect(updateBannerText(status({ managed: false }), 0, null)).toBeNull();
    expect(updateBannerText(status({ pending: null }), 0, null)).toBeNull();
  });

  it('stays quiet for a version the user postponed, and comes back for a newer one', () => {
    expect(updateBannerText(status(), 0, '0.1.5')).toBeNull();
    expect(updateBannerText(status({ pending: '0.1.6' }), 0, '0.1.5')?.title).toContain('0.1.6');
  });
});
