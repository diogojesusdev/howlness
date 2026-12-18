import type { OpenSpecSettings, Settings } from '@howlness/protocol';
import type { OpenSpecGlobalSettings } from '../../src/features/openspec/state.js';

/** An in-memory settings store for the app-wide OpenSpec stage configuration tests. */
export function fakeGlobalSettings(openspec: Partial<OpenSpecSettings> = {}): OpenSpecGlobalSettings {
  let current = { openspec: { ...openspec } } as unknown as Settings;
  return {
    get: () => current,
    save: (patch: Partial<Settings>) => {
      current = { ...current, ...patch };
      return current;
    },
  };
}
