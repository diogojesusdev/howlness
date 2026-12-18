import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUILTIN_SKILLS } from '../../src/builtin.js';
import { SHIPPED_STAGES, shippedStageDefs } from '../../src/features/openspec/shipped.js';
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
  it('ships SonarQube as an Apply check, off by default, with the local-only, non-intrusive template', () => {
    const item = sonar();
    expect(item).toMatchObject({ defaultOn: false, needs: 'Docker' });
    expect(item.stage).toMatchObject({ step: 'Apply', check: true, icon: '📡' });
    const task = item.stage.task;
    expect(task).toContain('docker run -d --name sonarqube-howlness -p 127.0.0.1:9099:9000');
    expect(task).toContain('Never use a shared or remote SonarQube or SonarCloud server');
    expect(task).toContain('never echo it');
    expect(task).toContain('do not edit build files or any other tracked file');
    expect(task).toMatch(/run `git status` in every repo and show it: it must show no change/);
    expect(task).not.toMatch(/mai-|\{pbi\}/);
  });

  it('runs SonarQube only where it is turned on, as a check of the Checks strip', () => {
    const settings = fakeGlobalSettings();
    const state = new OpenSpecState({ dir: () => path.join(dir, 'state-a'), settings });
    expect(checkNames(state)).toEqual(['E2E Validation', 'Code review', 'Code quality']);
    expect(state.shipped()[0]).toEqual(expect.objectContaining({ name: 'SonarQube', enabled: false, defaultOn: false, replaced: false, check: true }));

    state.setShipped('SonarQube', true);
    expect(checkNames(state)).toEqual(['E2E Validation', 'Code review', 'Code quality', 'SonarQube']);
    const def = stageByName('SonarQube', state.stages())!;
    expect(def).toMatchObject({ kind: 'run', check: true, branch: true });
    expect(def.custom).toBeUndefined();
    // The switch is app-wide, and survives a restart.
    expect(checkNames(state)).toContain('SonarQube');
    expect(checkNames(new OpenSpecState({ dir: () => path.join(dir, 'state-a'), settings }))).toContain('SonarQube');
    // Its template can be edited like any stage's.
    state.setTemplate('SonarQube', 'Only scan {change}.');
    expect(state.templates().SonarQube).toBe('Only scan {change}.');

    state.setShipped('SonarQube', false);
    expect(checkNames(state)).not.toContain('SonarQube');
    expect(() => state.setShipped('Nope', true)).toThrow('Unknown shipped stage');
    expect(() => state.setShipped('SonarQube', 'yes')).toThrow('enabled must be true or false');
  });

  it('gives way to a custom stage of the same name', () => {
    const state = new OpenSpecState({ dir: () => path.join(dir, 'state-c'), settings: fakeGlobalSettings() });
    state.setShipped('SonarQube', true);
    state.setCustomStages([{ ...sonar().stage, task: 'My own scan of {change}.' }]);
    const matches = state.stages().filter((stage) => stage.name === 'SonarQube');
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ custom: 'global', task: 'My own scan of {change}.' });
    expect(state.shipped()[0]).toMatchObject({ enabled: true, replaced: true });
    expect(shippedStageDefs({ shippedStages: { SonarQube: true } }, ['sonarqube'])).toEqual([]);
  });

  it('drops unknown or malformed shipped choices from the app-wide settings and ignores the old per-folder ones', () => {
    const settings = fakeGlobalSettings({ shippedStages: { SonarQube: 'on', Other: true } as unknown as Record<string, boolean> });
    const state = new OpenSpecState({ dir: () => path.join(dir, 'state-d'), settings });
    expect(state.shipped().find((item) => item.name === 'SonarQube')).toMatchObject({ enabled: false });
    expect(checkNames(state)).not.toContain('SonarQube');

    const file = path.join(dir, 'state-d', 'scope_d.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ shippedStages: { SonarQube: true } }));
    expect(checkNames(new OpenSpecState({ dir: () => path.join(dir, 'state-d') }))).not.toContain('SonarQube');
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

describe('shipped stages (5.2): Local env and Feature env', () => {
  it('ships both off by default, as Apply extras (not checks); Feature env asks for the Kubernetes MCP', () => {
    const state = new OpenSpecState({ dir: () => path.join(dir, 'state-env'), settings: fakeGlobalSettings() });
    expect(state.shipped().filter((item) => item.name !== 'SonarQube').map((item) => [item.name, item.enabled, item.check])).toEqual([
      ['Local env', false, false], ['Feature env', false, false],
    ]);
    expect(stageByName('Local env', state.stages())).toBeNull();
    state.setShipped('Local env', true);
    state.setShipped('Feature env', true);
    expect(stageByName('Local env', state.stages())).toMatchObject({ kind: 'extra', step: 'Apply', branch: true });
    expect(stageByName('Feature env', state.stages())).toMatchObject({ kind: 'extra', mcp: ['kubernetes'] });
    expect(stageByName('Local env', state.stages())!.mcp).toBeUndefined();
    expect(checkNames(state)).toEqual(['E2E Validation', 'Code review', 'Code quality']);
  });
});
