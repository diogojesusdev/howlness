import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { localDispatchableWorkflows, parseWorkflowDispatch } from '../../src/features/openspec/workflows.js';
import { dispatchableWorkflows, dispatchWorkflow, workflowRun } from '../../src/github.js';
import { tempDir } from '../helpers/tmp.js';

describe('parseWorkflowDispatch', () => {
  it('reads the inputs of a config-style workflow_dispatch trigger', () => {
    const yaml = [
      'name: Deploy',
      'on:',
      '  push:',
      '    branches: [main]',
      '  workflow_dispatch:',
      '    inputs:',
      '      env:',
      '        description: Target environment',
      '        type: choice',
      '        required: true',
      '        default: staging',
      '        options: [staging, prod]',
      '      dry:',
      '        type: boolean',
      '        default: false',
      '      tag:',
      '        description: Image tag',
      '        type: string',
      '        required: false',
    ].join('\n');
    expect(parseWorkflowDispatch(yaml)).toEqual([
      { name: 'env', type: 'choice', required: true, default: 'staging', options: ['staging', 'prod'], description: 'Target environment' },
      { name: 'dry', type: 'boolean', required: false, default: 'false', options: [], description: null },
      { name: 'tag', type: 'string', required: false, default: null, options: [], description: 'Image tag' },
    ]);
  });

  it('accepts a bare trigger, an empty workflow_dispatch and the list form (no inputs)', () => {
    expect(parseWorkflowDispatch('on: workflow_dispatch\n')).toEqual([]);
    expect(parseWorkflowDispatch('on:\n  workflow_dispatch:\n')).toEqual([]);
    expect(parseWorkflowDispatch('on: [push, workflow_dispatch]\n')).toEqual([]);
    // An unknown input type reads as a string, and an environment input keeps its type.
    expect(parseWorkflowDispatch('on:\n  workflow_dispatch:\n    inputs:\n      where:\n        type: environment\n      odd:\n        type: mystery\n'))
      .toEqual([
        { name: 'where', type: 'environment', required: false, default: null, options: [], description: null },
        { name: 'odd', type: 'string', required: false, default: null, options: [], description: null },
      ]);
  });

  it('is null when the workflow cannot be dispatched by hand, or is not YAML', () => {
    expect(parseWorkflowDispatch('on: push\n')).toBeNull();
    expect(parseWorkflowDispatch('on:\n  push:\n    branches: [main]\n')).toBeNull();
    expect(parseWorkflowDispatch('on: [push, pull_request]\n')).toBeNull();
    expect(parseWorkflowDispatch('not: [valid')).toBeNull();
  });
});

/** A gh that serves workflow listings, contents, dispatch and run status, recording every call. */
const FAKE_GH = `
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_GH_LOG, (process.env.GH_HOST ?? '') + '|' + args.join(' ') + '\\n');
const endpoint = args.find((part) => part.startsWith('repos/')) ?? '';
const out = (value) => process.stdout.write(JSON.stringify(value));
const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');
const entry = (name) => ({ name, path: '.github/workflows/' + name, type: 'file' });
const notFound = () => { process.stderr.write('gh: Not Found (HTTP 404)\\n'); process.exit(1); };
const DISPATCH_INPUTS = 'on:\\n  workflow_dispatch:\\n    inputs:\\n      env:\\n        type: choice\\n        options: [staging, prod]\\n        required: true\\n';
if (process.env.GH_HOST === 'github.atc.bmwgroup.net' && endpoint === 'repos/org/aggregator/actions/workflows') {
  out({ workflows: [{ id: 21, name: 'Deploy', path: '.github/workflows/deploy.yml', state: 'active' }] });
} else if (process.env.GH_HOST === 'github.atc.bmwgroup.net' && endpoint === 'repos/org/aggregator/contents/.github/workflows') {
  out([entry('deploy.yml')]);
} else if (process.env.GH_HOST === 'github.atc.bmwgroup.net' && endpoint.startsWith('repos/org/aggregator/contents/')) {
  out({ content: b64('on: workflow_dispatch\\n') });
} else if (endpoint === 'repos/acme/app/actions/workflows') {
  out({ workflows: [
    { id: 11, name: 'CI', path: '.github/workflows/ci.yml', state: 'active' },
    { id: 12, name: 'Deploy', path: '.github/workflows/deploy.yml', state: 'active' },
    { id: 13, name: 'Old', path: '.github/workflows/old.yml', state: 'disabled_manually' },
  ] });
} else if (endpoint === 'repos/acme/app/contents/.github/workflows?ref=no-workflows') {
  notFound();
} else if (endpoint === 'repos/acme/app/contents/.github/workflows?ref=feat%2Fx') {
  out([entry('deploy.yml'), entry('release.yml'), { name: 'notes.md', path: '.github/workflows/notes.md', type: 'file' }]);
} else if (endpoint === 'repos/acme/app/contents/.github/workflows') {
  out([entry('ci.yml'), entry('deploy.yml'), entry('old.yml')]);
} else if (endpoint === 'repos/acme/app/contents/.github/workflows/release.yml?ref=feat%2Fx') {
  out({ content: b64('on:\\n  workflow_dispatch:\\n    inputs:\\n      version:\\n        type: string\\n        required: true\\n') });
} else if (endpoint === 'repos/acme/app/contents/.github/workflows/deploy.yml?ref=feat%2Fx') {
  out({ content: b64(DISPATCH_INPUTS + '      tag:\\n        type: string\\n') });
} else if (endpoint.startsWith('repos/acme/app/contents/')) {
  const file = endpoint.split('/contents/')[1].split('?')[0];
  if (file === '.github/workflows/ci.yml') out({ content: b64('on: [push]\\n') });
  else if (file === '.github/workflows/deploy.yml') out({ content: b64(DISPATCH_INPUTS) });
  else out({ content: b64('on: workflow_dispatch\\n') });
} else if (endpoint === 'repos/acme/app/actions/workflows/deploy.yml/dispatches' || endpoint === 'repos/acme/app/actions/workflows/12/dispatches') {
  const body = fs.readFileSync(0, 'utf8');
  fs.writeFileSync(process.env.FAKE_GH_LOG + '.body', body);
  out({ workflow_run_id: 777, html_url: 'https://github.com/acme/app/actions/runs/777' });
} else if (endpoint === 'repos/acme/app/actions/runs/777') {
  out({ id: 777, status: 'in_progress', conclusion: null, html_url: 'https://github.com/acme/app/actions/runs/777', created_at: '2026-12-18T10:00:00Z' });
} else if (endpoint.startsWith('repos/acme/app/actions/workflows/deploy.yml/runs')) {
  out({ workflow_runs: [] });
} else { notFound(); }
`;

describe('localDispatchableWorkflows', () => {
  it('reads the dispatchable workflows and their inputs straight from a checkout, without gh', () => {
    const checkout = tempDir('local-workflows-');
    const dir = path.join(checkout, '.github', 'workflows');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'z-deploy.yml'), [
      'name: Deploy',
      'on:',
      '  workflow_dispatch:',
      '    inputs:',
      '      env:',
      '        type: choice',
      '        options: [staging, prod]',
      '        required: true',
      '      tag:',
      '        type: string',
      '',
    ].join('\n'));
    fs.writeFileSync(path.join(dir, 'a-checks.yml'), 'name: Checks\non: [push]\n');
    fs.writeFileSync(path.join(dir, 'release.yaml'), 'on: workflow_dispatch\n');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a workflow\n');
    const savedStub = process.env.HOWLNESS_GH_STUB;
    const marker = path.join(checkout, 'gh-was-called');
    // A gh stub that would leave a marker if anything spawned it.
    fs.writeFileSync(path.join(checkout, 'fail-gh.mjs'), `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'called'); process.exit(1);\n`);
    process.env.HOWLNESS_GH_STUB = path.join(checkout, 'fail-gh.mjs');
    try {
      expect(localDispatchableWorkflows(checkout)).toEqual([
        { id: 0, name: 'Deploy', path: '.github/workflows/z-deploy.yml', inputs: [
          { name: 'env', type: 'choice', required: true, default: null, options: ['staging', 'prod'], description: null },
          { name: 'tag', type: 'string', required: false, default: null, options: [], description: null },
        ] },
        // A workflow without `name:` takes its file name, and a dispatch trigger without inputs is still dispatchable.
        { id: 0, name: 'release', path: '.github/workflows/release.yaml', inputs: [] },
      ]);
      expect(fs.existsSync(marker)).toBe(false);
    } finally {
      if (savedStub === undefined) delete process.env.HOWLNESS_GH_STUB; else process.env.HOWLNESS_GH_STUB = savedStub;
      fs.rmSync(checkout, { recursive: true, force: true });
    }
  });

  it('is null when there is no checkout or no readable workflows folder, so the API can answer', () => {
    expect(localDispatchableWorkflows(null)).toBeNull();
    expect(localDispatchableWorkflows(undefined)).toBeNull();
    const empty = tempDir('no-workflows-');
    try {
      expect(localDispatchableWorkflows(empty)).toBeNull();
      expect(localDispatchableWorkflows(path.join(empty, 'missing'))).toBeNull();
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe('GitHub manual-deploy workflows', () => {
  let log = '';
  const saved = { stub: process.env.HOWLNESS_GH_STUB, log: process.env.FAKE_GH_LOG };
  beforeAll(() => {
    const root = tempDir('deploy-workflows');
    log = path.join(root, 'calls.log');
    fs.writeFileSync(path.join(root, 'fake-gh.mjs'), FAKE_GH);
    process.env.HOWLNESS_GH_STUB = path.join(root, 'fake-gh.mjs');
    process.env.FAKE_GH_LOG = log;
  });
  afterAll(() => {
    if (saved.stub === undefined) delete process.env.HOWLNESS_GH_STUB; else process.env.HOWLNESS_GH_STUB = saved.stub;
    if (saved.log === undefined) delete process.env.FAKE_GH_LOG; else process.env.FAKE_GH_LOG = saved.log;
  });

  it('lists only the workflows that can be dispatched, with their inputs', async () => {
    const list = await dispatchableWorkflows({ host: 'github.com', repo: 'acme/app' });
    expect(list).toEqual([
      { id: 12, name: 'Deploy', path: '.github/workflows/deploy.yml', inputs: [
        { name: 'env', type: 'choice', required: true, default: null, options: ['staging', 'prod'], description: null },
      ] },
    ]);
  });

  it('reads the workflows and their inputs on the branch dispatched, including ones only that branch has', async () => {
    const list = await dispatchableWorkflows({ host: 'github.com', repo: 'acme/app', ref: 'feat/x' });
    expect(list).toEqual([
      { id: 12, name: 'Deploy', path: '.github/workflows/deploy.yml', inputs: [
        { name: 'env', type: 'choice', required: true, default: null, options: ['staging', 'prod'], description: null },
        { name: 'tag', type: 'string', required: false, default: null, options: [], description: null },
      ] },
      { id: 0, name: 'release', path: '.github/workflows/release.yml', inputs: [
        { name: 'version', type: 'string', required: true, default: null, options: [], description: null },
      ] },
    ]);
    const calls = fs.readFileSync(log, 'utf8');
    expect(calls).toContain('github.com|api repos/acme/app/contents/.github/workflows?ref=feat%2Fx');
    expect(calls).toContain('github.com|api repos/acme/app/contents/.github/workflows/deploy.yml?ref=feat%2Fx');
    expect(calls).toContain('github.com|api repos/acme/app/contents/.github/workflows/release.yml?ref=feat%2Fx');
  });

  it('offers nothing to dispatch when the branch has no workflows folder', async () => {
    expect(await dispatchableWorkflows({ host: 'github.com', repo: 'acme/app', ref: 'no-workflows' })).toEqual([]);
  });

  it('asks a GitHub Enterprise host through GH_HOST, not only github.com', async () => {
    expect(await dispatchableWorkflows({ host: 'github.atc.bmwgroup.net', repo: 'org/aggregator' })).toEqual([
      { id: 21, name: 'Deploy', path: '.github/workflows/deploy.yml', inputs: [] },
    ]);
    expect(fs.readFileSync(log, 'utf8')).toContain('github.atc.bmwgroup.net|api repos/org/aggregator/actions/workflows');
  });

  it('dispatches with the ref and the inputs as strings, and returns the run it started', async () => {
    const started = await dispatchWorkflow({ host: 'github.com', repo: 'acme/app', workflow: 'deploy.yml', ref: 'feat/x', inputs: { env: 'staging', dry: 'false' } });
    expect(started).toEqual({ runId: 777, url: 'https://github.com/acme/app/actions/runs/777' });
    expect(JSON.parse(fs.readFileSync(`${log}.body`, 'utf8'))).toEqual({ ref: 'feat/x', inputs: { env: 'staging', dry: 'false' } });
  });

  it('reads one run\'s status, conclusion and address', async () => {
    expect(await workflowRun({ host: 'github.com', repo: 'acme/app', runId: 777 })).toEqual({
      id: 777, status: 'in_progress', conclusion: null, url: 'https://github.com/acme/app/actions/runs/777', createdAt: '2026-12-18T10:00:00Z',
    });
  });
});
