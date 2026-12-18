import { describe, expect, it } from 'vitest';
import { deployControlIcon, deployControlLabel, deployControlTip, showsMarkDeployed } from './deployControl';

describe('deploy control wording', () => {
  it('says the deploy mode in words, and names the repo in the tooltip', () => {
    expect(deployControlLabel(true)).toBe('Deploys on push');
    expect(deployControlLabel(false)).toBe('Deploy manually');
    expect(deployControlTip('acme/api', true)).toContain('acme/api deploys on push');
    expect(deployControlTip('acme/api', false)).toContain('Deploy acme/api manually');
  });

  it('offers Mark deployed only on a non-flagged repo whose manual deploy is pending', () => {
    expect(showsMarkDeployed({ target: { kind: 'folder' }, manualDeployPending: true })).toBe(true);
    expect(showsMarkDeployed({ target: { kind: 'folder' }, deploysOnPush: true, manualDeployPending: true })).toBe(false);
    expect(showsMarkDeployed({ target: { kind: 'folder' }, manualDeployPending: false })).toBe(false);
    expect(showsMarkDeployed({ manualDeployPending: true })).toBe(false);
  });
});

describe('deployControlIcon', () => {
  it('is a ticked checkbox when the repo deploys on push and an empty one for a manual deploy', () => {
    expect(deployControlIcon(true)).toBe('square-check');
    expect(deployControlIcon(false)).toBe('square');
  });
});
