import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_ARTIFACTS, parseSchemaArtifacts, readSchema, storeIdOf } from '../../src/features/openspec/schema.js';
import { copyFixture, FIXTURES } from './fixtures.js';

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('readSchema', () => {
  it('reads the custom tdd-workflow schema in order, with verify last', () => {
    const schema = readSchema(path.join(FIXTURES, 'tdd-store'));
    expect(schema.name).toBe('tdd-workflow');
    expect(schema.source).toBe('custom');
    expect(schema.error).toBeNull();
    expect(schema.artifacts.map((item) => item.id)).toEqual(['clarify', 'proposal', 'specs', 'design', 'review', 'test-plan', 'tasks', 'verify']);
    expect(schema.artifacts.find((item) => item.id === 'specs')!.generates).toBe('specs/**/*.md');
    expect(schema.artifacts.at(-1)!.generates).toBe('verify.md');
  });

  it('uses the builtin artifacts for the default spec-driven schema', () => {
    const schema = readSchema(path.join(FIXTURES, 'default-schema'));
    expect(schema).toEqual({ name: 'spec-driven', artifacts: DEFAULT_ARTIFACTS, source: 'builtin', error: null });
  });

  it('falls back to the builtin artifacts, with the reason, when schema.yaml is broken', () => {
    const dir = copyFixture('tdd-store');
    temps.push(dir);
    fs.writeFileSync(path.join(dir, 'openspec/schemas/tdd-workflow/schema.yaml'), 'artifacts:\n  - id: [unclosed\n  bad: : :\n');
    const schema = readSchema(dir);
    expect(schema.source).toBe('builtin');
    expect(schema.name).toBe('tdd-workflow');
    expect(schema.artifacts.map((item) => item.id)).toEqual(['proposal', 'specs', 'design', 'tasks']);
    expect(schema.error).toMatch(/could not be read/);
  });

  it('falls back when the named custom schema does not exist, and when config.yaml is broken', () => {
    const dir = copyFixture('tdd-store');
    temps.push(dir);
    fs.writeFileSync(path.join(dir, 'openspec/config.yaml'), 'schema: missing-one\n');
    expect(readSchema(dir).error).toMatch(/not found/);
    fs.writeFileSync(path.join(dir, 'openspec/config.yaml'), 'schema: [oops\n');
    const broken = readSchema(dir);
    expect([broken.name, broken.source, broken.error]).toEqual(['spec-driven', 'builtin', null]);
  });
});

describe('parseSchemaArtifacts', () => {
  it('needs an artifacts list and defaults generates to <id>.md', () => {
    expect(() => parseSchemaArtifacts({ name: 'x' })).toThrow(/no artifacts/);
    expect(parseSchemaArtifacts({ artifacts: [{ id: 'notes' }, { nope: 1 }, { id: 'notes' }] })).toEqual([{ id: 'notes', generates: 'notes.md' }]);
  });
});

describe('storeIdOf', () => {
  it('reads the store id, and null for a plain project', () => {
    expect(storeIdOf(path.join(FIXTURES, 'tdd-store'))).toBe('fixture-store');
    expect(storeIdOf(path.join(FIXTURES, 'default-schema'))).toBeNull();
  });
});
