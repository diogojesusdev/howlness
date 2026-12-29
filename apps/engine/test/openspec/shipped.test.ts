import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUILTIN_SKILLS } from '../../src/builtin.js';
import { sanitizeShipped, SHIPPED_STAGES, shippedStageDefs } from '../../src/features/openspec/shipped.js';
import { JAVA_SKILL, stageByName, STAGES } from '../../src/features/openspec/stages.js';
import { OpenSpecState } from '../../src/features/openspec/state.js';
import { tempDir } from '../helpers/tmp.js';
import { fakeGlobalSettings } from './global-settings.js';

let dir = '';
beforeAll(() => {
  dir = tempDir('openspec-shipped-');
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const sonar = () => SHIPPED_STAGES.find((item) => item.stage.name === 'SonarQube')!;
const checkNames = (state: OpenSpecState) => state.stages().filter((stage) => stage.check).map((stage) => stage.name);

describe('shipped stages (5.4)', () => {
  it('ships SonarQube as an Apply check, on by default, with the local-only, non-intrusive template', () => {
    const item = sonar();
    expect(item).toMatchObject({ defaultOn: true, needs: 'Docker' });
    expect(item.stage).toMatchObject({ step: 'Apply', check: true, icon: '📡' });
    const task = item.stage.task;
    expect(task).toContain('docker run -d --name sonarqube-howlness -p 127.0.0.1:9099:9000');
    expect(task).toContain('Never use a shared or remote SonarQube or SonarCloud server');
    expect(task).toContain('never echo it');
    expect(task).toContain('do not edit build files or any other tracked file');
    expect(task).toMatch(/run `git status` in every repo and show it: it must show no change/);
    expect(task).not.toMatch(/\{pbi\}/);
  });

  it('runs SonarQube by default as a check of the Checks strip, and an explicit off switches it off for good', () => {
    const settings = fakeGlobalSettings();
    const state = new OpenSpecState({ dir: () => path.join(dir, 'state-a'), settings });
    expect(checkNames(state)).toEqual(['E2E Validation', 'Code review', 'Code security', 'Code quality', 'SonarQube']);
    expect(state.shipped()[0]).toEqual(expect.objectContaining({ name: 'SonarQube', enabled: true, defaultOn: true, replaced: false, check: true }));

    const def = stageByName('SonarQube', state.stages())!;
    expect(def).toMatchObject({ kind: 'run', check: true, branch: true });
    expect(def.custom).toBeUndefined();
    // Its template can be edited like any stage's.
    state.setTemplate('SonarQube', 'Only scan {change}.');
    expect(state.templates().SonarQube).toBe('Only scan {change}.');

    // A saved off wins over the default, is app-wide, and survives a restart.
    state.setShipped('SonarQube', false);
    expect(checkNames(state)).not.toContain('SonarQube');
    expect(state.shipped()[0]).toMatchObject({ enabled: false, defaultOn: true });
    expect(checkNames(new OpenSpecState({ dir: () => path.join(dir, 'state-a'), settings }))).not.toContain('SonarQube');
    state.setShipped('SonarQube', true);
    expect(checkNames(state)).toContain('SonarQube');
    expect(() => state.setShipped('Nope', true)).toThrow('Unknown shipped stage');
    expect(() => state.setShipped('SonarQube', 'yes')).toThrow('enabled must be true or false');
  });

  it('gives way to a custom stage of the same name', () => {
    const state = new OpenSpecState({ dir: () => path.join(dir, 'state-c'), settings: fakeGlobalSettings() });
    state.setCustomStages([{ ...sonar().stage, task: 'My own scan of {change}.' }]);
    const matches = state.stages().filter((stage) => stage.name === 'SonarQube');
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ custom: 'global', task: 'My own scan of {change}.' });
    expect(state.shipped()[0]).toMatchObject({ enabled: true, replaced: true });
    // Only the replaced stage is left out: the env stages still ship on by default.
    expect(shippedStageDefs({ shippedStages: { SonarQube: true } }, ['sonarqube']).map((stage) => stage.name)).toEqual(['Local env', 'K8s env']);
  });

  it('drops unknown or malformed shipped choices from the app-wide settings and ignores the old per-folder ones', () => {
    // A malformed value is dropped, so the stage keeps its default (on); an unknown name is dropped too.
    const settings = fakeGlobalSettings({ shippedStages: { SonarQube: 'on', Other: true } as unknown as Record<string, boolean> });
    const state = new OpenSpecState({ dir: () => path.join(dir, 'state-d'), settings });
    expect(state.shipped().find((item) => item.name === 'SonarQube')).toMatchObject({ enabled: true });
    expect(state.shipped().map((item) => item.name)).not.toContain('Other');
    expect(checkNames(state)).toContain('SonarQube');

    // An old per-folder switch is ignored: the app-wide setting (here, the default on) decides.
    const file = path.join(dir, 'state-d', 'scope_d.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ shippedStages: { SonarQube: false } }));
    expect(checkNames(new OpenSpecState({ dir: () => path.join(dir, 'state-d') }))).toContain('SonarQube');
  });
});

describe('renamed shipped stages', () => {
  it('reads a shipped-stage switch saved under an old stage name as the renamed stage', () => {
    // The app-wide switch used to be saved under "Feature env"; it now belongs to K8s env.
    expect(sanitizeShipped({ 'Feature env': false })).toEqual({ 'K8s env': false });
    expect(sanitizeShipped({ 'Feature env': false, 'K8s env': true })).toEqual({ 'K8s env': true });
    const state = new OpenSpecState({ dir: () => path.join(dir, 'state-legacy-switch'), settings: fakeGlobalSettings({ shippedStages: { 'Feature env': false } as unknown as Record<string, boolean> }) });
    expect(state.shipped().find((item) => item.name === 'K8s env')).toMatchObject({ enabled: false, defaultOn: true });
    expect(stageByName('K8s env', state.stages())).toBeNull();
    expect(shippedStageDefs({ shippedStages: { 'Feature env': false } }, []).map((stage) => stage.name)).not.toContain('K8s env');
    // A user who had it on keeps it on under the new name too.
    expect(shippedStageDefs({ shippedStages: { 'Feature env': true } }, []).map((stage) => stage.name)).toContain('K8s env');
  });
});

describe('java-conventions (5.4)', () => {
  it('ships as a builtin skill without team-specific parts', () => {
    const skill = BUILTIN_SKILLS.find((item) => item.name === JAVA_SKILL)!;
    expect(skill).toBeDefined();
    expect(skill.description).toMatch(/\.java files only/);
    expect(skill.content).toMatch(/COD-01[\s\S]*STR-01[\s\S]*STY-01/);
    expect(skill.content).toMatch(/The repo wins/);
    expect(skill.content).not.toMatch(/CA\.micro|org\.jboss|Java 25|Quarkus/i);
  });

  it('is referenced by Apply, Code review and Code quality for .java files only', () => {
    for (const name of ['Apply', 'Code review', 'Code quality']) {
      const task = STAGES.find((stage) => stage.name === name)!.task;
      expect(task, name).toMatch(/For Java code \(\.java files\)[^\n]*java-conventions skill[^\n]*not[^\n]* other languages/);
    }
    expect(STAGES.find((stage) => stage.name === 'Code quality')).toMatchObject({ check: true });
    for (const name of ['Propose', 'Review', 'Sync', 'Archive']) expect(STAGES.find((stage) => stage.name === name)!.task).not.toMatch(/java/i);
  });
});

describe('shipped stages (5.2): Local env and K8s env', () => {
  it('ships both on by default, as Apply extras (not checks); K8s env asks for the Kubernetes MCP', () => {
    const state = new OpenSpecState({ dir: () => path.join(dir, 'state-env'), settings: fakeGlobalSettings() });
    expect(state.shipped().filter((item) => item.name !== 'SonarQube').map((item) => [item.name, item.enabled, item.check])).toEqual([
      ['Local env', true, false], ['K8s env', true, false],
    ]);
    expect(stageByName('Local env', state.stages())).toMatchObject({ kind: 'extra', step: 'Apply', branch: true });
    expect(stageByName('K8s env', state.stages())).toMatchObject({ kind: 'extra', mcp: ['kubernetes'] });
    expect(stageByName('Local env', state.stages())!.mcp).toBeUndefined();
    expect(checkNames(state)).toEqual(['E2E Validation', 'Code review', 'Code security', 'Code quality', 'SonarQube']);
    // Each can be switched off app-wide; the env stages are not checks, so the Checks strip keeps only SonarQube.
    state.setShipped('Local env', false);
    state.setShipped('K8s env', false);
    expect(stageByName('Local env', state.stages())).toBeNull();
    expect(stageByName('K8s env', state.stages())).toBeNull();
    expect(checkNames(state)).toEqual(['E2E Validation', 'Code review', 'Code security', 'Code quality', 'SonarQube']);
  });
});
