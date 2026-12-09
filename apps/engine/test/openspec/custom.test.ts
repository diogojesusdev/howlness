import { describe, expect, it } from 'vitest';
import type { CustomStage } from '@howlness/protocol';
import {
  EXAMPLE_STAGES,
  exportStages,
  importStages,
  mergeImported,
  mergeStages,
  parseCustomStages,
  sanitizeCustomStages,
  toStageDef,
  validateCustomStage,
} from '../../src/features/openspec/custom.js';
import { composeStagePrompt, STAGES, stageVariables, type StageDef } from '../../src/features/openspec/stages.js';
import { SUMMARY_STAGE } from '../../src/features/openspec/summary.js';

const statusOf = (run: () => unknown): number | undefined => {
  try {
    run();
  } catch (error) {
    return (error as { status?: number }).status;
  }
  return undefined;
};

const stage = (input: Partial<CustomStage> & { name: string }): CustomStage => validateCustomStage({ task: `Do {change} for ${input.name}`, ...input });

describe('validateCustomStage', () => {
  it('cleans a minimal stage: Apply step, words from the name, normal tier, no check', () => {
    expect(validateCustomStage({ name: '  Local   env ', task: '  Run {change}  ' })).toEqual({
      name: 'Local env', step: 'Apply', words: ['local-env'], own: null, preset: null, task: 'Run {change}', context: null, check: false, icon: null, tier: 'normal',
    });
    expect(validateCustomStage({ name: 'Docs+API v2.0', task: 'x' }).words).toEqual(['docs-api-v2-0']);
  });

  it('keeps its own words lowercased and deduplicated, and the optional fields', () => {
    expect(validateCustomStage({
      name: 'Sonar', step: 'Propose', words: ['SonarQube', 'sonarqube', ' scan '], own: 'my-sonar', preset: 'reviewer', task: 't',
      context: ' ctx ', check: true, icon: '📡', tier: 'strong',
    })).toEqual({
      name: 'Sonar', step: 'Propose', words: ['sonarqube', 'scan'], own: 'my-sonar', preset: 'reviewer', task: 't', context: 'ctx', check: true, icon: '📡', tier: 'strong',
    });
  });

  it('refuses bad names, with status 400', () => {
    expect(() => validateCustomStage(null)).toThrow(/must be an object/);
    expect(() => validateCustomStage([])).toThrow(/must be an object/);
    expect(() => validateCustomStage({ name: '   ', task: 'x' })).toThrow(/needs a name/);
    expect(() => validateCustomStage({ name: 'a/b', task: 'x' })).toThrow(/may only use letters/);
    expect(() => validateCustomStage({ name: '-dash', task: 'x' })).toThrow(/may only use letters/);
    expect(() => validateCustomStage({ name: 'x'.repeat(41), task: 'x' })).toThrow(/longer than 40/);
    expect(statusOf(() => validateCustomStage({ name: 'a/b', task: 'x' }))).toBe(400);
  });

  it('refuses the built-in names in any case, hidden ones and the Summary included', () => {
    for (const name of ['Apply', 'apply', 'CODE REVIEW', 'Open PR', 'Summary', 'summary']) {
      expect(() => validateCustomStage({ name, task: 'x' }), name).toThrow(/is a built-in stage/);
    }
  });

  it('refuses an unknown step, an empty task, bad words and wrong types', () => {
    expect(() => validateCustomStage({ name: 'X', step: 'Deploy', task: 'x' })).toThrow(/X: step must be one of Propose, Apply, Archive/);
    expect(() => validateCustomStage({ name: 'X', step: 3, task: 'x' })).toThrow(/step must be one of/);
    expect(() => validateCustomStage({ name: 'X', task: '   ' })).toThrow(/X: the prompt template \(task\) is empty/);
    expect(() => validateCustomStage({ name: 'X' })).toThrow(/is empty/);
    expect(() => validateCustomStage({ name: 'X', task: 'x', words: 'scan' })).toThrow(/words must be a list/);
    expect(() => validateCustomStage({ name: 'X', task: 'x', words: ['bad_word'] })).toThrow(/"bad_word" is not a skill word/);
    expect(() => validateCustomStage({ name: 'X', task: 'x', words: ['-lead'] })).toThrow(/is not a skill word/);
    expect(() => validateCustomStage({ name: 'X', task: 'x', own: 'bad skill' })).toThrow(/is not a skill name/);
    expect(() => validateCustomStage({ name: 'X', task: 'x', check: 'yes' })).toThrow(/check must be true or false/);
    expect(() => validateCustomStage({ name: 'X', task: 'x', tier: 'fast' })).toThrow(/tier must be strong or normal/);
    expect(() => validateCustomStage({ name: 'X', task: 'x', icon: 'x'.repeat(9) })).toThrow(/icon is longer than 8/);
    expect(() => validateCustomStage({ name: 'X', task: 'x', context: 3 })).toThrow(/context must be text/);
  });
});

describe('lists of custom stages', () => {
  it('parse refuses a repeated name (any case) and names the index of an invalid stage', () => {
    expect(parseCustomStages([{ name: 'A', task: 'x' }, { name: 'B', task: 'y' }]).map((item) => item.name)).toEqual(['A', 'B']);
    expect(() => parseCustomStages([{ name: 'Scan', task: 'x' }, { name: 'scan', task: 'y' }])).toThrow('Two stages are named "scan"');
    expect(() => parseCustomStages([{ name: 'A', task: 'x' }, { name: 'Apply', task: 'y' }])).toThrow(/^Stage 2: "Apply" is a built-in stage/);
    expect(() => parseCustomStages({ name: 'A', task: 'x' })).toThrow(/must be a list/);
    expect(parseCustomStages([])).toEqual([]);
  });

  it('sanitize keeps the valid stages and drops the rest and repeats', () => {
    const kept = sanitizeCustomStages([{ name: 'A', task: 'x' }, { name: 'Apply', task: 'x' }, 'junk', { name: 'B' }, { name: 'a', task: 'again' }, { name: 'C', task: 'z' }]);
    expect(kept.map((item) => item.name)).toEqual(['A', 'C']);
    expect(sanitizeCustomStages({ stages: [] })).toEqual([]);
    expect(sanitizeCustomStages(undefined)).toEqual([]);
  });
});

describe('toStageDef', () => {
  it('runs a check stage as a run stage told about the branch', () => {
    expect(toStageDef(stage({ name: 'Scan', check: true, icon: '📡', preset: 'reviewer', own: 'scan-skill', tier: 'strong', context: 'ctx' }), 'scope')).toEqual({
      name: 'Scan', step: 'Apply', kind: 'run', words: ['scan'], own: 'scan-skill', preset: 'reviewer', tier: 'strong', branch: true, check: true, icon: '📡',
      custom: 'scope', task: 'Do {change} for Scan', context: 'ctx',
    });
  });

  it('runs other stages as extras; an Archive one is not told the branch', () => {
    const apply = toStageDef(stage({ name: 'Notes' }), 'global');
    expect(apply).toMatchObject({ kind: 'extra', check: false, branch: true, custom: 'global', context: '' });
    expect(apply).not.toHaveProperty('icon');
    expect(apply).not.toHaveProperty('own');
    expect(apply).not.toHaveProperty('preset');
    expect(toStageDef(stage({ name: 'Proposal notes', step: 'Propose' }), 'global')).toMatchObject({ kind: 'extra', branch: true });
    expect(toStageDef(stage({ name: 'Release notes', step: 'Archive' }), 'global')).toMatchObject({ kind: 'extra', branch: false });
    expect(toStageDef(stage({ name: 'Final scan', step: 'Archive', check: true }), 'global')).toMatchObject({ kind: 'run', branch: true });
  });
});

describe('mergeStages', () => {
  const names = (stages: StageDef[]) => stages.map((item) => item.name);

  it('puts the built-ins first, then the extras, the library and the folder stages', () => {
    const merged = mergeStages([stage({ name: 'Lib' })], [stage({ name: 'Mine' })], [SUMMARY_STAGE]);
    expect(names(merged)).toEqual([...names(STAGES), 'Summary', 'Lib', 'Mine']);
    expect(merged.find((item) => item.name === 'Lib')!.custom).toBe('global');
    expect(merged.find((item) => item.name === 'Mine')!.custom).toBe('scope');
    expect(mergeStages([], [])).toEqual(STAGES);
  });

  it('lets a folder stage replace a library stage of the same name, in any case', () => {
    const merged = mergeStages([stage({ name: 'Scan', task: 'library' }), stage({ name: 'Other' })], [stage({ name: 'SCAN', task: 'folder' })]);
    const custom = merged.filter((item) => item.custom);
    expect(custom.map((item) => [item.name, item.custom, item.task])).toEqual([['Other', 'global', 'Do {change} for Other'], ['SCAN', 'scope', 'folder']]);
  });
});

describe('import and export', () => {
  const a = stage({ name: 'A' });
  const b = stage({ name: 'B', check: true });

  it('reads an export, a bare list, one stage, and JSON text', () => {
    expect(importStages(exportStages([a, b]))).toEqual([a, b]);
    expect(importStages([{ name: 'A', task: 'Do {change} for A' }])).toEqual([a]);
    expect(importStages({ name: 'A', task: 'Do {change} for A' })).toEqual([a]);
    expect(importStages(JSON.stringify(exportStages([b])))).toEqual([b]);
    expect(importStages(JSON.stringify({ name: 'A', task: 'Do {change} for A' }))).toEqual([a]);
  });

  it('refuses invalid JSON, an empty file and invalid stages', () => {
    expect(() => importStages('{ nope')).toThrow('The file is not valid JSON');
    expect(() => importStages('[]')).toThrow('The file has no stages');
    expect(() => importStages(exportStages([]))).toThrow('The file has no stages');
    expect(() => importStages('42')).toThrow(/must be a list/);
    expect(() => importStages([{ name: 'Apply', task: 'x' }])).toThrow(/^Stage 1: "Apply" is a built-in stage/);
    expect(statusOf(() => importStages('{ nope'))).toBe(400);
  });

  it('merges imported stages, replacing one of the same name in place', () => {
    const c = stage({ name: 'C' });
    const newA = stage({ name: 'a', task: 'new' });
    expect(mergeImported([a, b], [newA, c])).toEqual([newA, b, c]);
  });

  it('round-trips the examples through an exported file', () => {
    const text = JSON.stringify(exportStages(EXAMPLE_STAGES));
    expect(JSON.parse(text)).toMatchObject({ howlness: 'openspec-stages', version: 1 });
    expect(importStages(text)).toEqual(EXAMPLE_STAGES);
  });
});

describe('the example stages', () => {
  const [sonar, env] = EXAMPLE_STAGES as [CustomStage, CustomStage];

  it('are valid custom stages: SonarQube a check, Local env not', () => {
    for (const example of EXAMPLE_STAGES) expect(validateCustomStage(example)).toEqual(example);
    expect(sonar).toMatchObject({ name: 'SonarQube', check: true, step: 'Apply', icon: '📡' });
    expect(env).toMatchObject({ name: 'Local env', check: false, step: 'Apply' });
  });

  it('use the generic variables and nothing of one team\'s set-up', () => {
    for (const example of EXAMPLE_STAGES) {
      for (const text of [example.task, example.context ?? '']) {
        expect(text, example.name).toContain('{target repos}');
        expect(text, example.name).toContain('{env folder}');
        for (const banned of ['{pbi', '{code repos}', '{pr repos}', 'MAI', 'mai-', 'BMW', 'Figma']) expect(text, `${example.name}: ${banned}`).not.toContain(banned);
      }
    }
  });

  it('composes the SonarQube prompt with the env folder and its own container', () => {
    const vars = stageVariables({ change: null, name: 'add-x', branch: 'feature/x', envFolder: 'C:/data/openspec/env/s1/add-x' });
    const prompt = composeStagePrompt(toStageDef(sonar, 'global'), { vars });
    expect(prompt).toMatch(/^Work on change add-x\.\nRun a SonarQube analysis of the code written for add-x/);
    expect(prompt).toContain('or put them in a file in C:/data/openspec/env/s1/add-x.');
    expect(prompt).toContain('`sonarqube-howlness`');
    expect(prompt).toContain('howlness-add-x-<timestamp>');
    expect(prompt).not.toContain('{env folder}');
    expect(prompt).not.toContain('{target repos}');
    expect(prompt).toMatch(/This folder is on branch feature\/x: work on that branch/);
  });
});

describe('MCP servers of a custom stage (Phase 5.3)', () => {
  const base = { name: 'Cluster', task: 'Look at {change}' };
  it('keeps valid server names, once, and only when there are some', () => {
    expect(validateCustomStage({ ...base, mcp: ['kubernetes', 'kubernetes', ' grafana '] }).mcp).toEqual(['kubernetes', 'grafana']);
    expect(validateCustomStage(base)).not.toHaveProperty('mcp');
    expect(validateCustomStage({ ...base, mcp: [] })).not.toHaveProperty('mcp');
    expect(toStageDef(validateCustomStage({ ...base, mcp: ['kubernetes'] }), 'scope').mcp).toEqual(['kubernetes']);
  });

  it('refuses names an MCP config could not have, and too many', () => {
    expect(statusOf(() => validateCustomStage({ ...base, mcp: 'kubernetes' }))).toBe(400);
    expect(statusOf(() => validateCustomStage({ ...base, mcp: ['kube rnetes'] }))).toBe(400);
    expect(statusOf(() => validateCustomStage({ ...base, mcp: ['a', 'b', 'c', 'd', 'e', 'f'] }))).toBe(400);
  });

  it('the Feature env example asks for the Kubernetes MCP and only reads the cluster unless told otherwise', () => {
    const feature = EXAMPLE_STAGES.find((stage) => stage.name === 'Feature env')!;
    expect(validateCustomStage(feature)).toEqual(feature);
    expect(feature.mcp).toEqual(['kubernetes']);
    expect(feature.task).toMatch(/This task only reads the cluster: change nothing in it/);
    expect(feature.task).toMatch(/Never touch production/);
    expect(feature.task).toContain('"type":"configmap"');
  });
});