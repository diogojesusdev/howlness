import { describe, expect, it } from 'vitest';
import { deployControlIcon, deployControlLabel, deployControlTip, deployFields, deployInputs, deployRunText, showsMarkDeployed } from './deployControl';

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
