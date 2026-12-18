import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Settings } from '@howlness/protocol';
import { repoTargetKey } from '../../src/features/openspec/repos.js';
import { OpenSpecState, sanitizeScopeSettings, type OpenSpecGlobalSettings } from '../../src/features/openspec/state.js';
import { tempDir } from '../helpers/tmp.js';

// The stage templates, skills, custom stages and shipped-stage switches are app-wide
// (settings.json → openspec). A scope keeps its review overrides, check order and stage settings.

let dir = '';
beforeEach(() => {
  dir = tempDir('openspec-state-');
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function fakeSettings(initial: Partial<Settings> = {}): OpenSpecGlobalSettings {
  let current = { openspec: {}, ...initial } as unknown as Settings;
  return {
    get: () => current,
    save: (patch: Partial<Settings>) => {
      current = { ...current, ...patch };
      return current;
    },
  };
}

describe('OpenSpecState', () => {
  it('keeps the global skill, template and shipped choices across restarts, and review overrides per scope', () => {
    const settings = fakeSettings();
    const state = new OpenSpecState({ dir: () => dir, settings });
    state.setSkill('Apply', 'my-apply');
    state.setSkill('Review', '');
    state.setTemplate('Apply', 'Do {change}');
    state.setShipped('SonarQube', true);
    state.setReviewOverride('scope_a', 'harden-auth', true);
    expect(() => state.setSkill('Nope', 'x')).toThrow(/Unknown stage/);
    expect(() => state.setTemplate('Nope', 'x')).toThrow(/Unknown stage/);

    const again = new OpenSpecState({ dir: () => dir, settings });
    expect(again.skills()).toEqual({ Apply: 'my-apply', Review: '' });
    expect(again.templates()).toEqual({ Apply: 'Do {change}' });
    expect(again.shipped().find((item) => item.name === 'SonarQube')).toMatchObject({ enabled: true });
    expect(again.get('scope_a')).toEqual({ reviewOverrides: ['harden-auth'], checkOrder: [], changeRepos: {}, agentRepos: {} });
    expect(again.get('scope_b')).toEqual({ reviewOverrides: [], checkOrder: [], changeRepos: {}, agentRepos: {} });

    again.setSkill('Apply', null);
    again.setTemplate('Apply', '   ');
    again.setReviewOverride('scope_a', 'harden-auth', false);
    const third = new OpenSpecState({ dir: () => dir, settings });
    expect(third.skills()).toEqual({ Review: '' });
    expect(third.templates()).toEqual({});
    expect(third.get('scope_a').reviewOverrides).toEqual([]);
  });

  it('applies a workspace patch and forgets a removed scope', () => {
    const state = new OpenSpecState({ dir: () => dir });
    state.update('scope_a', { checkOrder: ['Archive'], stageSettings: { Apply: { thinking: 'low' } } });
    expect(state.get('scope_a')).toMatchObject({
      checkOrder: ['Archive'],
      stageSettingsByBackend: { openrouter: { Apply: { thinking: 'low' } } },
    });
    expect(fs.existsSync(path.join(dir, 'scope_a.json'))).toBe(true);
    state.remove('scope_a');
    expect(fs.existsSync(path.join(dir, 'scope_a.json'))).toBe(false);
    expect(state.get('scope_a').checkOrder).toEqual([]);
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
    expect(old).toMatchObject({ checkOrder: ['SonarQube'] });
    expect(old).not.toHaveProperty('checkSequential');
  });

  it('drops wrong types from a hand-edited per-scope file, including the old per-folder stage choices', () => {
    expect(sanitizeScopeSettings({ reviewOverrides: ['c', 'c', 4, ''], skills: { Apply: 'a' }, templates: 'x', customStages: [] }))
      .toEqual({ reviewOverrides: ['c'], checkOrder: [], changeRepos: {}, agentRepos: {} });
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
    expect(new OpenSpecState({ dir: () => dir }).get('scope_x')).toEqual({ reviewOverrides: [], checkOrder: [], changeRepos: {}, agentRepos: {} });
  });

  it('drops unknown stages and invalid values from the global stage configuration', () => {
    const settings = fakeSettings({
      openspec: {
        templates: { Apply: 'ok', Nope: 'x', Summary: 's', Broken: 4 },
        skills: { Apply: 'a', Nope: 'b', Sync: 3 },
        shippedStages: { SonarQube: 'on', Other: true },
      },
    });
    const state = new OpenSpecState({ dir: () => dir, settings });
    expect(state.templates()).toEqual({ Apply: 'ok', Summary: 's' });
    expect(state.skills()).toEqual({ Apply: 'a' });
    expect(state.shipped().find((item) => item.name === 'SonarQube')).toMatchObject({ enabled: false });
  });

  it('moves the old per-folder stage choices into the app-wide settings once', () => {
    const first = path.join(dir, 'scope_a.json');
    const second = path.join(dir, 'scope_b.json');
    fs.writeFileSync(first, JSON.stringify({
      templates: { Apply: 'A {change}' }, skills: { Apply: 'skill-a' }, shippedStages: { SonarQube: true },
      customStages: [{ name: 'Mine', task: 'Mine {change}' }], reviewOverrides: ['x'],
    }));
    fs.writeFileSync(second, JSON.stringify({
      templates: { Apply: 'B {change}', Review: 'R {change}' }, skills: { Review: '' },
      customStages: [{ name: 'Theirs', task: 'Theirs {change}' }],
    }));
    // The most recently written folder file wins a conflict.
    const now = Date.now() / 1000;
    fs.utimesSync(first, now - 10, now - 10);
    fs.utimesSync(second, now, now);
    const settings = fakeSettings();
    const state = new OpenSpecState({ dir: () => dir, settings });
    expect(state.templates()).toEqual({ Apply: 'B {change}', Review: 'R {change}' });
    expect(state.skills()).toEqual({ Apply: 'skill-a', Review: '' });
    expect(state.library().map((stage) => stage.name)).toEqual(['Mine', 'Theirs']);
    expect(state.shipped().find((item) => item.name === 'SonarQube')).toMatchObject({ enabled: true });
    expect(state.get('scope_a').reviewOverrides).toEqual(['x']);
    // The old choices are no longer in the folder's own settings.
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'scope_a.json'), 'utf8')).templates).toBeUndefined();
    // A later load reads the app-wide maps and never migrates again.
    settings.save({ openspec: { ...settings.get().openspec, templates: { Apply: 'new {change}' } } });
    const again = new OpenSpecState({ dir: () => dir, settings });
    expect(again.templates()).toEqual({ Apply: 'new {change}' });
    void state;
  });

  it('remembers a repo deploy mode per target, across changes, and forgets it when cleared', () => {
    const state = new OpenSpecState({ dir: () => dir });
    state.setChangeRepos('scope_a', 'one', [{ kind: 'repo', host: 'github.com', repo: 'acme/api' }]);
    state.setChangeRepos('scope_a', 'two', [{ kind: 'repo', host: 'github.com', repo: 'acme/api' }, { kind: 'folder', path: 'C:/code/web' }]);
    expect(state.deployModes('scope_a')).toEqual({});
    state.setDeployMode('scope_a', { kind: 'repo', host: 'GitHub.com', repo: 'acme/api' }, 'push');
    state.setDeployMode('scope_a', { kind: 'folder', path: 'C:/code/web' }, 'manual');
    const again = new OpenSpecState({ dir: () => dir });
    const folderKey = repoTargetKey({ kind: 'folder', path: 'C:/code/web' });
    expect(again.deployModes('scope_a')).toEqual({ 'repo:github.com/acme/api': 'push', [folderKey]: 'manual' });
    // A different workspace keeps its own answer.
    expect(again.deployModes('scope_b')).toEqual({});
    again.setDeployMode('scope_a', { kind: 'repo', host: 'github.com', repo: 'acme/api' }, null);
    expect(new OpenSpecState({ dir: () => dir }).get('scope_a').deployModes).toEqual({ [folderKey]: 'manual' });
    expect(sanitizeScopeSettings({ deployModes: { 'repo:github.com/acme/api': 'push', 'folder:C:/code/web': 'manual', 'repo:x/y': 'nope', nope: 'push' } }))
      .toMatchObject({ deployModes: { 'repo:github.com/acme/api': 'push', 'folder:C:/code/web': 'manual' } });
  });

  it('reads old deploy flags and manual traces into the three-state deploy modes', () => {
    // A repo flagged before deploy modes existed stays automatic, and the legacy field is dropped.
    const flagged = sanitizeScopeSettings({ deployOnPush: { 'repo:github.com/acme/api': true, 'folder:C:/code/web': 'yes', nope: true, 'repo:x/y': false } });
    expect(flagged.deployModes).toEqual({ 'repo:github.com/acme/api': 'push' });
    expect(flagged).not.toHaveProperty('deployOnPush');
    // An unflagged repo with nothing remembered is left unchosen, not turned into a manual one.
    expect(sanitizeScopeSettings({ deployOnPush: { 'repo:x/y': false } }).deployModes).toBeUndefined();
    // An unflagged repo with a remembered manual workflow or a deploy mark was clearly manual, so it keeps that mode.
    const legacy = sanitizeScopeSettings({
      deployOnPush: { 'repo:github.com/acme/api': true },
      deployWorkflows: { 'harden-auth': { 'repo:github.com/acme/web': { workflow: 'deploy.yml', inputs: {} } } },
      manualDeploys: { 'harden-auth': { 'folder:c:/code/web': 123 } },
    });
    expect(legacy.deployModes).toEqual({ 'repo:github.com/acme/api': 'push', 'repo:github.com/acme/web': 'manual', 'folder:c:/code/web': 'manual' });
    // A stored deploy mode wins over the legacy fields.
    expect(sanitizeScopeSettings({ deployModes: { 'repo:github.com/acme/api': 'manual' }, deployOnPush: { 'repo:github.com/acme/api': true } }).deployModes)
      .toEqual({ 'repo:github.com/acme/api': 'manual' });
  });

  it('remembers manual deploy marks per change and target, and forgets them when cleared', () => {
    const dir = tempDir('openspec-manual-');
    const state = new OpenSpecState({ dir: () => dir });
    const target = { kind: 'folder', path: 'C:/code/web' } as const;
    expect(state.manualDeploys('scope_a', 'harden-auth')).toEqual({});
    const marked = state.setManualDeploy('scope_a', 'harden-auth', target, 1_700_000_000_000, true);
    const key = repoTargetKey(target);
    expect(marked.manualDeploys?.['harden-auth']).toEqual({ [key]: 1_700_000_000_000 });
    expect(state.manualDeploys('scope_a', 'harden-auth')).toEqual({ [key]: 1_700_000_000_000 });
    expect(state.manualDeploys('scope_a', 'other-change')).toEqual({});
    const cleared = state.setManualDeploy('scope_a', 'harden-auth', target, null, false);
    expect(cleared).not.toHaveProperty('manualDeploys');
    expect(() => state.setManualDeploy('scope_a', 'harden-auth', target, null, true)).toThrow(/no pushed commit/);
    expect(sanitizeScopeSettings({ manualDeploys: { 'harden-auth': { 'folder:c:/code/web': 123, bad: 'x', neg: -1 }, '../evil': { a: 1 }, empty: {} } }))
      .toMatchObject({ manualDeploys: { 'harden-auth': { 'folder:c:/code/web': 123 } } });
    fs.rmSync(dir, { recursive: true, force: true });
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
