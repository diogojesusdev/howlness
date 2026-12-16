import { describe, expect, it } from 'vitest';
import { BUILTIN_PRESETS } from '../src/config.js';

describe('built-in presets', () => {
  it('limit no tool: only the hidden read-only preset, which hooks and read-only sub-agents run on, has a tool list', () => {
    const limited = BUILTIN_PRESETS.filter((preset) => preset.tools?.length || preset.excludeTools?.length).map((preset) => preset.id);
    expect(limited).toEqual(['read-only']);
    expect(BUILTIN_PRESETS.find((preset) => preset.id === 'read-only')?.hidden).toBe(true);
    expect(BUILTIN_PRESETS.find((preset) => preset.id === 'explorer')?.tools).toBeUndefined();
  });
});
