import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUILTIN_SKILLS } from '../../src/builtin.js';
import { SHIPPED_STAGES, shippedStageDefs } from '../../src/features/openspec/shipped.js';
import { JAVA_SKILL, stageByName, STAGES } from '../../src/features/openspec/stages.js';
import { OpenSpecState } from '../../src/features/openspec/state.js';
import { tempDir } from '../helpers/tmp.js';

let dir = '';
beforeAll(() => {
  dir = tempDir('openspec-shipped-');
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const sonar = () => SHIPPED_STAGES.find((item) => item.stage.name === 'SonarQube')!;
const checkNames = (state: OpenSpecState, scopeId: string) => state.stages(scopeId).filter((stage) => stage.check).map((stage) => stage.name);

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
    const state = new OpenSpecState({ dir: () => path.join(dir, 'state-a') });
    expect(checkNames(state, 'scope_a')).toEqual(['Code review', 'Code quality']);
    expect(state.shipped('scope_a')[0]).toEqual(expect.objectContaining({ name: 'SonarQube', enabled: false, defaultOn: false, replaced: false, check: true }));

    state.setShipped('scope_a', 'SonarQube', true);
    expect(checkNames(state, 'scope_a')).toEqual(['Code review', 'Code quality', 'SonarQube']);
    const def = stageByName('SonarQube', state.stages('scope_a'))!;
    expect(def).toMatchObject({ kind: 'run', check: true, branch: true });
    expect(def.custom).toBeUndefined();
    // Other folders are not affected, and the choice survives a restart.
    expect(checkNames(state, 'scope_b')).not.toContain('SonarQube');
    expect(checkNames(new OpenSpecState({ dir: () => path.join(dir, 'state-a') }), 'scope_a')).toContain('SonarQube');
    // Its template can be edited like any stage's.
    state.setTemplate('scope_a', 'SonarQube', 'Only scan {change}.');
    expect(state.get('scope_a').templates.SonarQube).toBe('Only scan {change}.');

    state.setShipped('scope_a', 'SonarQube', false);
    expect(checkNames(state, 'scope_a')).not.toContain('SonarQube');
    expect(() => state.setShipped('scope_a', 'Nope', true)).toThrow('Unknown shipped stage');
    expect(() => state.setShipped('scope_a', 'SonarQube', 'yes')).toThrow('enabled must be true or false');
  });

  it('gives way to a custom stage of the same name', () => {
    const state = new OpenSpecState({ dir: () => path.join(dir, 'state-c') });
    state.setShipped('scope_c', 'SonarQube', true);
    state.setCustomStages('scope_c', [{ ...sonar().stage, task: 'My own scan of {change}.' }]);
    const matches = state.stages('scope_c').filter((stage) => stage.name === 'SonarQube');
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ custom: 'scope', task: 'My own scan of {change}.' });
    expect(state.shipped('scope_c')[0]).toMatchObject({ enabled: true, replaced: true });
    expect(shippedStageDefs({ skills: {}, templates: {}, reviewOverrides: [], checkOrder: [], checkSequential: false, customStages: [], shippedStages: { SonarQube: true } }, ['sonarqube'])).toEqual([]);
  });

  it('drops unknown or malformed shipped choices from a hand-edited file', () => {
    const file = path.join(dir, 'state-d', 'scope_d.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ shippedStages: { SonarQube: 'on', Other: true } }));
    const state = new OpenSpecState({ dir: () => path.join(dir, 'state-d') });
    expect(state.get('scope_d').shippedStages).toBeUndefined();
    expect(checkNames(state, 'scope_d')).not.toContain('SonarQube');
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
    const state = new OpenSpecState({ dir: () => path.join(dir, 'state-env') });
    expect(state.shipped('scope_e').filter((item) => item.name !== 'SonarQube').map((item) => [item.name, item.enabled, item.check])).toEqual([
      ['Local env', false, false], ['Feature env', false, false],
    ]);
    expect(stageByName('Local env', state.stages('scope_e'))).toBeNull();
    state.setShipped('scope_e', 'Local env', true);
    state.setShipped('scope_e', 'Feature env', true);
    expect(stageByName('Local env', state.stages('scope_e'))).toMatchObject({ kind: 'extra', step: 'Apply', branch: true });
    expect(stageByName('Feature env', state.stages('scope_e'))).toMatchObject({ kind: 'extra', mcp: ['kubernetes'] });
    expect(stageByName('Local env', state.stages('scope_e'))!.mcp).toBeUndefined();
    expect(checkNames(state, 'scope_e')).toEqual(['Code review', 'Code quality']);
  });
});