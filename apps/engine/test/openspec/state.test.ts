import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stageSettingsFor, type Settings } from '@howlness/protocol';
import { sanitizeStageSettings } from '../../src/features/openspec/stages.js';
import { repoTargetKey } from '../../src/features/openspec/repos.js';
import {
  OpenSpecState,
  sanitizeDeployModes,
  sanitizeDeployWorkflows,
  sanitizeScopeSettings,
  type OpenSpecGlobalSettings,
} from '../../src/features/openspec/state.js';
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

  it('reads a check order saved under a merged check name as the checks it stood for', () => {
    fs.writeFileSync(path.join(dir, 'scope_e.json'), JSON.stringify({ checkOrder: ['SonarQube', 'Code review & quality'] }));
    expect(new OpenSpecState({ dir: () => dir }).get('scope_e').checkOrder).toEqual(['SonarQube', 'Code quality', 'Code review']);
    fs.writeFileSync(path.join(dir, 'scope_f.json'), JSON.stringify({ checkOrder: ['Code Review', 'Code review'] }));
    expect(new OpenSpecState({ dir: () => dir }).get('scope_f').checkOrder).toEqual(['Code quality', 'Code review']);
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

  it('reads stage choices saved under a stage\'s old name as the renamed stage, globally and per workspace', () => {
    const settings = fakeSettings({ openspec: { stageSettingsByBackend: { openrouter: { 'Feature env': { thinking: 'high', contextLimit: 12_000 } } as never } } });
    expect(sanitizeStageSettings(stageSettingsFor(settings.get(), 'openrouter'))).toEqual({ 'K8s env': { thinking: 'high', contextLimit: 12_000 } });
    // The legacy single global map too.
    const legacy = fakeSettings({ openspec: { stageSettings: { 'Feature env': { contextLimit: 45_000 } } as never } });
    expect(sanitizeStageSettings(stageSettingsFor(legacy.get(), 'openrouter'))).toEqual({ 'K8s env': { contextLimit: 45_000 } });
    // A workspace file saved before the rename keeps its choice under the new name.
    expect(sanitizeScopeSettings({ stageSettings: { 'Feature env': { model: 'b/m' } } as never }).stageSettings).toEqual({ 'K8s env': { model: 'b/m' } });
    expect(sanitizeScopeSettings({ stageSettingsByBackend: { deepseek: { 'Feature env': { thinking: 'low' } } } } as never).stageSettingsByBackend).toEqual({ deepseek: { 'K8s env': { thinking: 'low' } } });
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
    // The malformed switch is dropped, so SonarQube keeps its default (on); an unknown name is dropped too.
    expect(state.shipped().find((item) => item.name === 'SonarQube')).toMatchObject({ enabled: true });
    expect(state.shipped().map((item) => item.name)).toEqual(['SonarQube', 'Local env', 'K8s env']);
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

  it('remembers a repo deploy mode app-wide, across workspaces and changes, and forgets it when cleared', () => {
    const settings = fakeSettings();
    const state = new OpenSpecState({ dir: () => dir, settings });
    expect(state.deployModes()).toEqual({});
    state.setDeployMode({ kind: 'repo', host: 'GitHub.com', repo: 'acme/api' }, 'push');
    state.setDeployMode({ kind: 'folder', path: 'C:/code/web' }, 'manual');
    const folderKey = repoTargetKey({ kind: 'folder', path: 'C:/code/web' });
    const again = new OpenSpecState({ dir: () => dir, settings });
    expect(again.deployModes()).toEqual({ 'repo:github.com/acme/api': 'push', [folderKey]: 'manual' });
    // The preference belongs to the repo, not to a workspace: another scope reads the same answer.
    expect(again.get('scope_b')).not.toHaveProperty('deployModes');
    expect(settings.get().openspec?.deployModes).toEqual({ 'repo:github.com/acme/api': 'push', [folderKey]: 'manual' });
    again.setDeployMode({ kind: 'repo', host: 'github.com', repo: 'acme/api' }, null);
    expect(new OpenSpecState({ dir: () => dir, settings }).deployModes()).toEqual({ [folderKey]: 'manual' });
    expect(sanitizeDeployModes({ 'repo:github.com/acme/api': 'push', 'folder:C:/code/web': 'manual', 'repo:x/y': 'nope', nope: 'push' }))
      .toEqual({ 'repo:github.com/acme/api': 'push', 'folder:C:/code/web': 'manual' });
  });

  it('remembers the manual workflow and last inputs per repo app-wide, and forgets them when cleared', () => {
    const settings = fakeSettings();
    const state = new OpenSpecState({ dir: () => dir, settings });
    const target = { kind: 'repo', host: 'github.com', repo: 'acme/api' } as const;
    const key = repoTargetKey(target);
    expect(state.deployWorkflows()).toEqual({});
    state.setDeployWorkflow(target, { workflow: '.github/workflows/deploy.yml', inputs: { env: 'prod', dry: 'true' } });
    const again = new OpenSpecState({ dir: () => dir, settings });
    expect(again.deployWorkflows()).toEqual({ [key]: { workflow: '.github/workflows/deploy.yml', inputs: { env: 'prod', dry: 'true' } } });
    // Nothing of it lands in a scope file: it is the repo's choice, not one workspace's.
    expect(again.get('scope_a')).not.toHaveProperty('deployWorkflows');
    expect(fs.existsSync(path.join(dir, 'scope_a.json'))).toBe(false);
    again.setDeployWorkflow(target, null);
    expect(new OpenSpecState({ dir: () => dir, settings }).deployWorkflows()).toEqual({});
    expect(sanitizeDeployWorkflows({ [key]: { workflow: 'deploy.yml', inputs: { tag: 7, bad: {} } }, 'repo:x/y': { workflow: '' }, nope: { workflow: 'a.yml' } }))
      .toEqual({ [key]: { workflow: 'deploy.yml', inputs: { tag: '7' } } });
  });

  it('moves the per-scope deploy preferences into the app-wide settings once, keeping the latest file and stripping them', () => {
    const older = path.join(dir, 'scope_old.json');
    const newer = path.join(dir, 'scope_new.json');
    fs.writeFileSync(older, JSON.stringify({
      deployOnPush: { 'repo:github.com/acme/api': true },
      deployModes: { 'repo:github.com/acme/web': 'manual' },
      deployWorkflows: { 'harden-auth': { 'repo:github.com/acme/ui': { workflow: '.github/workflows/ui.yml', inputs: { env: 'staging' } } } },
    }));
    fs.writeFileSync(newer, JSON.stringify({
      deployModes: { 'repo:github.com/acme/web': 'push' },
      deployWorkflows: { 'harden-auth': { 'repo:github.com/acme/ui': { workflow: '.github/workflows/ui.yml', inputs: { env: 'prod' } } } },
      manualDeploys: { 'harden-auth': { 'folder:c:/code/legacy': 123 } },
      checkOrder: ['Code review'],
    }));
    const now = Date.now() / 1000;
    fs.utimesSync(older, now - 100, now - 100);
    fs.utimesSync(newer, now, now);
    const settings = fakeSettings();
    const state = new OpenSpecState({ dir: () => dir, settings });
    expect(state.deployModes()).toEqual({
      'repo:github.com/acme/api': 'push',
      'repo:github.com/acme/web': 'push',
      'repo:github.com/acme/ui': 'manual',
      'folder:c:/code/legacy': 'manual',
    });
    expect(state.deployWorkflows()).toEqual({ 'repo:github.com/acme/ui': { workflow: '.github/workflows/ui.yml', inputs: { env: 'prod' } } });
    // The moved keys are gone from the scope files; the per-change marks and the rest stay.
    const stripped = JSON.parse(fs.readFileSync(newer, 'utf8'));
    expect(stripped.deployModes).toBeUndefined();
    expect(stripped.deployWorkflows).toBeUndefined();
    expect(stripped.manualDeploys).toEqual({ 'harden-auth': { 'folder:c:/code/legacy': 123 } });
    expect(stripped.checkOrder).toEqual(['Code review']);
    const old = JSON.parse(fs.readFileSync(older, 'utf8'));
    expect(old.deployOnPush).toBeUndefined();
    expect(old.deployModes).toBeUndefined();
    expect(old.deployWorkflows).toBeUndefined();
    // sanitizeScopeSettings no longer carries deploy preferences; only the per-change marks stay.
    const scope = sanitizeScopeSettings({ deployModes: { 'repo:github.com/acme/api': 'push' }, deployOnPush: { 'repo:github.com/acme/api': true }, deployWorkflows: { 'harden-auth': { 'repo:github.com/acme/api': { workflow: 'x.yml', inputs: {} } } }, manualDeploys: { 'harden-auth': { 'repo:github.com/acme/api': 123 } } });
    expect(scope).not.toHaveProperty('deployModes');
    expect(scope).not.toHaveProperty('deployOnPush');
    expect(scope).not.toHaveProperty('deployWorkflows');
    expect(scope.manualDeploys).toEqual({ 'harden-auth': { 'repo:github.com/acme/api': 123 } });
    // A later start reads the app-wide maps and never migrates again.
    settings.save({ openspec: { ...settings.get().openspec, deployModes: { 'repo:github.com/acme/api': 'manual' } } });
    expect(new OpenSpecState({ dir: () => dir, settings }).deployModes()).toEqual({ 'repo:github.com/acme/api': 'manual' });
  });

  it('keeps the stage migration reading a file whose deploy keys were moved out first', () => {
    fs.writeFileSync(path.join(dir, 'scope_both.json'), JSON.stringify({
      templates: { Apply: 'Do {change}' },
      deployModes: { 'repo:github.com/acme/api': 'push' },
    }));
    const settings = fakeSettings();
    const state = new OpenSpecState({ dir: () => dir, settings });
    expect(state.templates()).toEqual({ Apply: 'Do {change}' });
    expect(state.deployModes()).toEqual({ 'repo:github.com/acme/api': 'push' });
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
