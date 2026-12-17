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
    expect(again.get('scope_a')).toEqual({ skills: { Apply: 'my-apply', Review: '' }, templates: { Apply: 'Do {change}' }, reviewOverrides: ['harden-auth'], checkOrder: [], customStages: [], changeRepos: {}, agentRepos: {} });
    expect(again.get('scope_b')).toEqual({ skills: {}, templates: {}, reviewOverrides: [], checkOrder: [], customStages: [], changeRepos: {}, agentRepos: {} });

    again.setSkill('scope_a', 'Apply', null);
    again.setTemplate('scope_a', 'Apply', '   ');
    again.setReviewOverride('scope_a', 'harden-auth', false);
    expect(new OpenSpecState({ dir: () => dir }).get('scope_a')).toEqual({ skills: { Review: '' }, templates: {}, reviewOverrides: [], checkOrder: [], customStages: [], changeRepos: {}, agentRepos: {} });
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

  it('reads a check order saved under the merged check\'s old name as its new one', () => {
    fs.writeFileSync(path.join(dir, 'scope_e.json'), JSON.stringify({ checkOrder: ['SonarQube', 'Code review & quality'] }));
    expect(new OpenSpecState({ dir: () => dir }).get('scope_e').checkOrder).toEqual(['SonarQube', 'Code Review']);
  });

  it('keeps the check order as saved (deduplicated) and ignores a run mode left by an older version', () => {
    const state = new OpenSpecState({ dir: () => dir });
    state.update('scope_c', { checkOrder: ['Code quality', 'Code quality', 'SonarQube', 3] });
    expect(new OpenSpecState({ dir: () => dir }).get('scope_c')).toMatchObject({ checkOrder: ['Code quality', 'SonarQube'] });
    fs.writeFileSync(path.join(dir, 'scope_d.json'), JSON.stringify({ checkOrder: ['SonarQube'], checkSequential: true }));
    const old = new OpenSpecState({ dir: () => dir }).get('scope_d');
    expect(old).toMatchObject({ checkOrder: ['SonarQube'], customStages: [] });
    expect(old).not.toHaveProperty('checkSequential');
  });

  it('drops unknown stages and wrong types from a hand-edited file', () => {
    expect(sanitizeScopeSettings({ skills: { Apply: 'a', Nope: 'b', Sync: 3 }, templates: 'x', reviewOverrides: ['c', 'c', 4, ''] }))
      .toEqual({ skills: { Apply: 'a' }, templates: {}, reviewOverrides: ['c'], checkOrder: [], customStages: [], changeRepos: {}, agentRepos: {} });
    expect(sanitizeScopeSettings({
      repos: [{ kind: 'repo', host: 'GitHub.com', repo: 'acme/api.git' }, { kind: 'repo', host: 'github.com', repo: 'acme/api' }, { kind: 'folder' }, 'x'],
      changeRepos: { 'harden-auth': [{ kind: 'folder', path: 'C:/code/app' }], '../evil': [{ kind: 'folder', path: 'C:/x' }], 'empty-one': [] },
      agentRepos: { 'harden-auth': ['folder:c:/code/app', 3], '../evil': ['x'] },
    })).toMatchObject({
      legacyRepos: [{ kind: 'repo', host: 'github.com', repo: 'acme/api' }],
      changeRepos: { 'harden-auth': [{ kind: 'folder', path: 'C:/code/app' }] },
      agentRepos: { 'harden-auth': ['folder:c:/code/app'] },
    });
    fs.writeFileSync(path.join(dir, 'scope_x.json'), '{ not json');
    expect(new OpenSpecState({ dir: () => dir }).get('scope_x')).toEqual({ skills: {}, templates: {}, reviewOverrides: [], checkOrder: [], customStages: [], changeRepos: {}, agentRepos: {} });
  });

  it('remembers which repos deploy on push per target, across changes, and forgets the flag when it is turned off', () => {
    const state = new OpenSpecState({ dir: () => dir });
    state.setChangeRepos('scope_a', 'one', [{ kind: 'repo', host: 'github.com', repo: 'acme/api' }]);
    state.setChangeRepos('scope_a', 'two', [{ kind: 'repo', host: 'github.com', repo: 'acme/api' }, { kind: 'folder', path: 'C:/code/web' }]);
    state.setDeployOnPush('scope_a', { kind: 'repo', host: 'GitHub.com', repo: 'acme/api' }, true);
    const again = new OpenSpecState({ dir: () => dir });
    expect(again.deployOnPush('scope_a')).toEqual({ 'repo:github.com/acme/api': true });
    // A different workspace keeps its own answer.
    expect(again.deployOnPush('scope_b')).toEqual({});
    again.setDeployOnPush('scope_a', { kind: 'repo', host: 'github.com', repo: 'acme/api' }, false);
    expect(new OpenSpecState({ dir: () => dir }).get('scope_a')).not.toHaveProperty('deployOnPush');
    expect(sanitizeScopeSettings({ deployOnPush: { 'repo:github.com/acme/api': true, 'folder:C:/code/web': 'yes', nope: true, 'repo:x/y': false } })).toMatchObject({ deployOnPush: { 'repo:github.com/acme/api': true } });
  });

  it('gives each existing change the old workspace-wide repo list once, then drops it', () => {
    fs.writeFileSync(path.join(dir, 'scope_m.json'), JSON.stringify({
      repos: [{ kind: 'repo', host: 'github.com', repo: 'acme/api' }],
      changeRepos: { mine: [{ kind: 'repo', host: 'github.com', repo: 'acme/web' }] },
    }));
    const state = new OpenSpecState({ dir: () => dir });
    state.pruneChangeRepos('scope_m', new Set(['mine', 'older']));
    const after = new OpenSpecState({ dir: () => dir }).get('scope_m');
    expect(after.legacyRepos).toBeUndefined();
    expect(after.changeRepos.mine).toEqual([{ kind: 'repo', host: 'github.com', repo: 'acme/web' }]);
    expect(after.changeRepos.older).toEqual([{ kind: 'repo', host: 'github.com', repo: 'acme/api' }]);
    // A change made after the move starts with nothing.
    state.pruneChangeRepos('scope_m', new Set(['mine', 'older', 'fresh']));
    expect(state.changeRepos('scope_m', 'fresh')).toEqual([]);
  });
});
