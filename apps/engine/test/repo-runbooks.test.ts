import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runbookSlug, type LocalEnvStatus } from '@howlness/protocol';
import { listRepoRunbooks, localEnvText, readManifest, repoRunbookFile, RUNBOOKS } from '../src/env/localenv.js';
import { tempDir } from './helpers/tmp.js';

/** The per-repo runbooks of a change's env folder: file naming and safety, the manifest listing, and what agents are told. */

let dir = '';

beforeEach(() => {
  dir = tempDir('repo-runbooks-');
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('runbookSlug', () => {
  it('keeps plain repo names and turns anything else into dashes', () => {
    expect(runbookSlug('payments-api')).toBe('payments-api');
    expect(runbookSlug('acme/payments api')).toBe('acme-payments-api');
    expect(runbookSlug('  Repo.Name_1  ')).toBe('Repo.Name_1');
  });

  it('never leaves a leading dot, a path part or an empty name that could escape the folder', () => {
    expect(runbookSlug('../../etc/passwd')).toBe('etc-passwd');
    expect(runbookSlug('..')).toBe('');
    expect(runbookSlug('...')).toBe('');
    expect(runbookSlug('a\\b:c')).toBe('a-b-c');
    expect(runbookSlug('x'.repeat(300))).toHaveLength(80);
  });
});

describe('repoRunbookFile', () => {
  it('is runbooks/<slug>.md inside the env folder', () => {
    expect(repoRunbookFile(dir, 'acme/api')).toBe(path.join(path.resolve(dir), RUNBOOKS, 'acme-api.md'));
  });

  it('refuses a name that leaves no safe file name', () => {
    expect(repoRunbookFile(dir, '..')).toBeNull();
    expect(repoRunbookFile(dir, '')).toBeNull();
    expect(repoRunbookFile(dir, undefined)).toBeNull();
    expect(repoRunbookFile(dir, 42)).toBeNull();
  });
});

describe('readManifest and the per-repo runbooks', () => {
  it('lists the repos that have a runbook, next to the shared one', async () => {
    expect(await listRepoRunbooks(dir)).toEqual([]);
    expect(await readManifest(dir)).toMatchObject({ manifest: null, runbook: false, runbooks: [] });
    fs.mkdirSync(path.join(dir, RUNBOOKS));
    fs.writeFileSync(path.join(dir, RUNBOOKS, 'web.md'), '# web');
    fs.writeFileSync(path.join(dir, RUNBOOKS, 'api.md'), '# api');
    fs.writeFileSync(path.join(dir, RUNBOOKS, 'notes.txt'), 'not a runbook');
    fs.mkdirSync(path.join(dir, RUNBOOKS, 'folder.md'));
    fs.writeFileSync(path.join(dir, 'RUNBOOK.md'), '# shared');
    expect(await readManifest(dir)).toMatchObject({ runbook: true, runbooks: ['api', 'web'] });
  });
});

describe('localEnvText', () => {
  const status = (extra: Partial<LocalEnvStatus>): LocalEnvStatus => ({
    change: 'c', dir, manifest: true, error: null, runbook: false, runbooks: [], canStartAll: false, startAllCommand: null, services: [], links: [], ...extra,
  });

  it('points agents at the per-repo runbooks and still names the shared fallback', () => {
    const text = localEnvText(status({ runbooks: ['api', 'web'], runbook: true }));
    expect(text).toContain(path.join(dir, RUNBOOKS));
    expect(text).toContain('api.md, web.md');
    expect(text).toContain(path.join(dir, 'RUNBOOK.md'));
  });

  it('names no runbook when there is none', () => {
    const text = localEnvText(status({}));
    expect(text).not.toContain(path.join(dir, RUNBOOKS));
    expect(text).not.toContain('RUNBOOK.md');
  });
});
