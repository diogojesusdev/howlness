import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OpenSpecState, sanitizeScopeSettings } from '../../src/features/openspec/state.js';
import { tempDir } from '../helpers/tmp.js';

// Ported from MAI Workstation test/workspaceSessions.test.js ("the store keeps
// removal and stage choices across restarts"): skill and prompt choices now
// live per scope, together with the review overrides.

let dir = '';
beforeEach(() => {
  dir = tempDir('openspec-state-');
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('OpenSpecState', () => {
  it('keeps skill, template and review-override choices across restarts', () => {
    const state = new OpenSpecState({ dir: () => dir });
    state.setSkill('scope_a', 'Apply', 'my-apply');
    state.setSkill('scope_a', 'Review', '');
    state.setTemplate('scope_a', 'Apply', 'Do {change}');
    state.setReviewOverride('scope_a', 'harden-auth', true);
    expect(() => state.setSkill('scope_a', 'Nope', 'x')).toThrow(/Unknown stage/);
    expect(() => state.setTemplate('scope_a', 'Nope', 'x')).toThrow(/Unknown stage/);

    const again = new OpenSpecState({ dir: () => dir });
    expect(again.get('scope_a')).toEqual({ skills: { Apply: 'my-apply', Review: '' }, templates: { Apply: 'Do {change}' }, reviewOverrides: ['harden-auth'] });
    expect(again.get('scope_b')).toEqual({ skills: {}, templates: {}, reviewOverrides: [] });

    again.setSkill('scope_a', 'Apply', null);
    again.setTemplate('scope_a', 'Apply', '   ');
    again.setReviewOverride('scope_a', 'harden-auth', false);
    expect(new OpenSpecState({ dir: () => dir }).get('scope_a')).toEqual({ skills: { Review: '' }, templates: {}, reviewOverrides: [] });
  });

  it('applies a UI patch and forgets a removed scope', () => {
    const state = new OpenSpecState({ dir: () => dir });
    state.update('scope_a', { skills: { Apply: 'x', Sync: null }, templates: { Archive: 'Archive {change}' } });
    expect(state.get('scope_a')).toMatchObject({ skills: { Apply: 'x' }, templates: { Archive: 'Archive {change}' } });
    expect(fs.existsSync(path.join(dir, 'scope_a.json'))).toBe(true);
    state.remove('scope_a');
    expect(fs.existsSync(path.join(dir, 'scope_a.json'))).toBe(false);
    expect(state.get('scope_a').skills).toEqual({});
    expect(() => state.get('../evil')).toThrow(/Invalid scope id/);
  });

  it('drops unknown stages and wrong types from a hand-edited file', () => {
    expect(sanitizeScopeSettings({ skills: { Apply: 'a', Nope: 'b', Sync: 3 }, templates: 'x', reviewOverrides: ['c', 'c', 4, ''] }))
      .toEqual({ skills: { Apply: 'a' }, templates: {}, reviewOverrides: ['c'] });
    fs.writeFileSync(path.join(dir, 'scope_x.json'), '{ not json');
    expect(new OpenSpecState({ dir: () => dir }).get('scope_x')).toEqual({ skills: {}, templates: {}, reviewOverrides: [] });
  });
});
