import { describe, expect, it } from 'vitest';
import {
  deployControlIcon,
  deployControlLabel,
  deployControlTip,
  deployFields,
  deployInitialWorkflow,
  deployInputs,
  deployOptionIcon,
  deployRunText,
  deployWorkflowValues,
  showsMarkDeployed,
} from './deployControl';

describe('deploy control wording', () => {
  it('names each of the three deploy states in words, and names the repo in the tooltip', () => {
    expect(deployControlLabel('push')).toBe('Deploys on push');
    expect(deployControlLabel('manual')).toBe('Manual deploy');
    expect(deployControlLabel(null)).toBe('Deploy mode');
    expect(deployControlTip('acme/api', 'push')).toContain('acme/api deploys on push');
    expect(deployControlTip('acme/api', 'manual')).toContain('Deploy acme/api manually');
    expect(deployControlTip('acme/api', null)).toContain('Choose how acme/api deploys');
  });

  it('offers Mark deployed only on a manual-mode repo whose manual deploy is pending', () => {
    expect(showsMarkDeployed({ target: { kind: 'folder' }, deployMode: 'manual', manualDeployPending: true })).toBe(true);
    expect(showsMarkDeployed({ target: { kind: 'folder' }, deployMode: 'push', manualDeployPending: true })).toBe(false);
    expect(showsMarkDeployed({ target: { kind: 'folder' }, deployMode: null, manualDeployPending: true })).toBe(false);
    expect(showsMarkDeployed({ target: { kind: 'folder' }, deployMode: 'manual', manualDeployPending: false })).toBe(false);
    expect(showsMarkDeployed({ manualDeployPending: true, deployMode: 'manual' })).toBe(false);
  });
});

describe('deployControlIcon', () => {
  it('is a ticked checkbox when the repo deploys on push and an empty one otherwise', () => {
    expect(deployControlIcon('push')).toBe('square-check');
    expect(deployControlIcon('manual')).toBe('square');
    expect(deployControlIcon(null)).toBe('square');
  });
});

describe('deployOptionIcon', () => {
  it('ticks only the option that is the repo\'s current mode, and neither while no mode is chosen', () => {
    expect(deployOptionIcon('push', 'push')).toBe('square-check');
    expect(deployOptionIcon('manual', 'manual')).toBe('square-check');
    // A repo with no chosen mode ticks neither option, and an option offered to switch to is never ticked.
    expect(deployOptionIcon('push', null)).toBe('square');
    expect(deployOptionIcon('manual', null)).toBe('square');
    expect(deployOptionIcon('manual', 'push')).toBe('square');
    expect(deployOptionIcon('push', 'manual')).toBe('square');
  });
});

describe('manual-deploy workflow selection and values', () => {
  const workflows = [{ path: '.github/workflows/deploy.yml' }, { path: '.github/workflows/release.yml' }];
  const remembered = { workflow: '.github/workflows/release.yml', inputs: { version: '2.0' } };

  it('starts on the remembered workflow when the branch offers it, else the first one', () => {
    expect(deployInitialWorkflow(workflows, remembered)).toBe('.github/workflows/release.yml');
    expect(deployInitialWorkflow(workflows, { workflow: '.github/workflows/gone.yml' })).toBe('.github/workflows/deploy.yml');
    expect(deployInitialWorkflow(workflows, null)).toBe('.github/workflows/deploy.yml');
    expect(deployInitialWorkflow([], remembered)).toBe('');
  });

  it('gives remembered inputs only to the workflow they were remembered for, so a switch starts from defaults', () => {
    expect(deployWorkflowValues('.github/workflows/release.yml', remembered)).toEqual({ version: '2.0' });
    // Another workflow gets none of them, even an input with the same name: its form starts from its own defaults.
    expect(deployWorkflowValues('.github/workflows/deploy.yml', remembered)).toEqual({});
    expect(deployWorkflowValues('.github/workflows/deploy.yml', null)).toEqual({});
    // A copy: editing the form never writes back into the remembered choice.
    const values = deployWorkflowValues('.github/workflows/release.yml', remembered);
    values.version = 'changed';
    expect(remembered.inputs).toEqual({ version: '2.0' });
  });
});

describe('the manual-deploy inputs form', () => {
  const workflow = { inputs: [
    { name: 'env', type: 'choice' as const, required: true, default: 'staging', options: ['staging', 'prod'], description: 'Target environment' },
    { name: 'dry', type: 'boolean' as const, required: false, default: null, options: [], description: null },
    { name: 'tag', type: 'string' as const, required: true, default: null, options: [], description: 'Image tag' },
  ] };

  it('prefills remembered values over the workflow defaults, and a boolean starts false', () => {
    const fields = deployFields(workflow, { env: 'prod', dry: 'true' });
    expect(fields.map((field) => [field.name, field.value])).toEqual([['env', 'prod'], ['dry', 'true'], ['tag', '']]);
    // With nothing remembered the defaults stand; a choice without a default falls back to its first option.
    expect(deployFields(workflow, null).map((field) => field.value)).toEqual(['staging', 'false', '']);
    expect(deployFields({ inputs: [{ name: 'pick', type: 'choice', required: false, default: null, options: ['a', 'b'], description: null }] }, {}))
      .toMatchObject([{ value: 'a' }]);
    expect(fields[2]!.hint).toBe('Image tag');
  });

  it('lists the required inputs still empty and sends every value as a string', () => {
    const empty = deployInputs(deployFields(workflow, null));
    expect(empty.missing).toEqual(['tag']);
    expect(deployInputs(deployFields(workflow, { tag: 'v1', dry: 'true' }))).toEqual({ inputs: { env: 'staging', dry: 'true', tag: 'v1' }, missing: [] });
  });

  it('says a run\'s state in words', () => {
    expect(deployRunText({ status: 'queued', conclusion: null })).toBe('Queued…');
    expect(deployRunText({ status: 'in_progress', conclusion: null })).toBe('Running…');
    expect(deployRunText({ status: 'completed', conclusion: 'success' })).toBe('Deployed');
    expect(deployRunText({ status: 'completed', conclusion: 'failure' })).toBe('Failed (failure)');
  });
});
