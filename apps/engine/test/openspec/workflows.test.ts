import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseWorkflowDispatch } from '../../src/features/openspec/workflows.js';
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
if (process.env.GH_HOST === 'github.atc.bmwgroup.net' && endpoint === 'repos/org/aggregator/actions/workflows') {
  out({ workflows: [{ id: 21, name: 'Deploy', path: '.github/workflows/deploy.yml', state: 'active' }] });
} else if (process.env.GH_HOST === 'github.atc.bmwgroup.net' && endpoint.startsWith('repos/org/aggregator/contents/')) {
  out({ content: b64('on: workflow_dispatch\\n') });
} else if (endpoint === 'repos/acme/app/actions/workflows') {
  out({ workflows: [
    { id: 11, name: 'CI', path: '.github/workflows/ci.yml', state: 'active' },
    { id: 12, name: 'Deploy', path: '.github/workflows/deploy.yml', state: 'active' },
    { id: 13, name: 'Old', path: '.github/workflows/old.yml', state: 'disabled_manually' },
  ] });
} else if (endpoint.startsWith('repos/acme/app/contents/')) {
  const file = endpoint.split('/contents/')[1];
  if (file === '.github/workflows/ci.yml') out({ content: b64('on: [push]\\n') });
  else if (file === '.github/workflows/deploy.yml') out({ content: b64('on:\\n  workflow_dispatch:\\n    inputs:\\n      env:\\n        type: choice\\n        options: [staging, prod]\\n        required: true\\n') });
  else out({ content: b64('on: workflow_dispatch\\n') });
} else if (endpoint === 'repos/acme/app/actions/workflows/deploy.yml/dispatches' || endpoint === 'repos/acme/app/actions/workflows/12/dispatches') {
  const body = fs.readFileSync(0, 'utf8');
  fs.writeFileSync(process.env.FAKE_GH_LOG + '.body', body);
  out({ workflow_run_id: 777, html_url: 'https://github.com/acme/app/actions/runs/777' });
} else if (endpoint === 'repos/acme/app/actions/runs/777') {
  out({ id: 777, status: 'in_progress', conclusion: null, html_url: 'https://github.com/acme/app/actions/runs/777', created_at: '2026-12-18T10:00:00Z' });
} else if (endpoint.startsWith('repos/acme/app/actions/workflows/deploy.yml/runs')) {
  out({ workflow_runs: [] });
} else { process.stderr.write('gh: Not Found (HTTP 404)\\n'); process.exit(1); }
`;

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
