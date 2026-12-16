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
  it('is runbooks/<slug>.<env>.md inside the env folder, one per environment', () => {
    expect(repoRunbookFile(dir, 'acme/api', 'local')).toBe(path.join(path.resolve(dir), RUNBOOKS, 'acme-api.local.md'));
    expect(repoRunbookFile(dir, 'acme/api', 'k8s')).toBe(path.join(path.resolve(dir), RUNBOOKS, 'acme-api.k8s.md'));
  });

  it('refuses a name that leaves no safe file name', () => {
    expect(repoRunbookFile(dir, '..', 'local')).toBeNull();
    expect(repoRunbookFile(dir, '', 'local')).toBeNull();
    expect(repoRunbookFile(dir, undefined, 'k8s')).toBeNull();
    expect(repoRunbookFile(dir, 42, 'k8s')).toBeNull();
    expect(repoRunbookFile(dir, 'api', 'prod' as 'local')).toBeNull();
  });
});

describe('readManifest and the per-repo runbooks', () => {
  it('lists the repos that have a runbook, per environment, and ignores the older <repo>.md files', async () => {
    expect(await listRepoRunbooks(dir, 'local')).toEqual([]);
    expect(await readManifest(dir)).toMatchObject({ manifest: null, runbook: false, runbooks: [], k8sRunbooks: [] });
    fs.mkdirSync(path.join(dir, RUNBOOKS));
    fs.writeFileSync(path.join(dir, RUNBOOKS, 'web.local.md'), '# web');
    fs.writeFileSync(path.join(dir, RUNBOOKS, 'api.local.md'), '# api');
    fs.writeFileSync(path.join(dir, RUNBOOKS, 'api.k8s.md'), '# api in the cluster');
    fs.writeFileSync(path.join(dir, RUNBOOKS, 'old.md'), '# written before there were two environments');
    fs.writeFileSync(path.join(dir, RUNBOOKS, 'notes.txt'), 'not a runbook');
    fs.mkdirSync(path.join(dir, RUNBOOKS, 'folder.local.md'));
    fs.writeFileSync(path.join(dir, 'RUNBOOK.md'), '# shared');
    expect(await readManifest(dir)).toMatchObject({ runbook: true, runbooks: ['api', 'web'], k8sRunbooks: ['api'] });
  });
});

describe('localEnvText', () => {
  const status = (extra: Partial<LocalEnvStatus>): LocalEnvStatus => ({
    change: 'c', dir, manifest: true, error: null, runbook: false, runbooks: [], k8sRunbooks: [], canStartAll: false, startAllCommand: null, services: [], links: [], ...extra,
  });

  it('tells agents where the runbooks of both environments are and which exist', () => {
    const text = localEnvText(status({ runbooks: ['api', 'web'], k8sRunbooks: ['api'] }));
    expect(text).toContain(path.join(dir, RUNBOOKS));
    expect(text).toContain('<repo>.local.md');
    expect(text).toContain('<repo>.k8s.md');
    expect(text).toContain('api.local.md, web.local.md, api.k8s.md');
    expect(text).toContain('the one of the environment tab they have open');
  });

  it('still says where they go when none is written, and never mentions the shared RUNBOOK.md', () => {
    const text = localEnvText(status({ runbook: true }));
    expect(text).toContain('None are written yet');
    expect(text).not.toContain('RUNBOOK.md');
  });
});
