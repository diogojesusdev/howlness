import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findBinary, installPlan, parseAwsProfiles, parseGhStatus } from '../src/cli-tools-detect.js';

describe('AWS profiles', () => {
  it('names profiles and their kind without reading any key', () => {
    const config = [
      '[default]', 'region = eu-west-1',
      '[profile dev-sso]', 'sso_session = corp', 'sso_account_id = 123', 'sso_role_name = Admin',
      '[sso-session corp]', 'sso_start_url = https://x.awsapps.com/start',
      '[profile deploy]', 'role_arn = arn:aws:iam::1:role/deploy', 'source_profile = default',
      '[profile legacy]', 'credential_process = /bin/creds',
    ].join('\n');
    const credentials = ['[default]', 'aws_access_key_id = AKIAEXAMPLE', 'aws_secret_access_key = hunter2', '[ci]', 'aws_access_key_id = AKIA2'].join('\n');
    const found = parseAwsProfiles(config, credentials);
    expect(found.map((item) => item.id)).toEqual(['default', 'dev-sso', 'deploy', 'legacy', 'ci']);
    expect(found.find((item) => item.id === 'dev-sso')!.detail).toBe('SSO');
    expect(found.find((item) => item.id === 'default')!.detail).toBe('access keys');
    expect(found.find((item) => item.id === 'deploy')!.detail).toBe('role');
    expect(JSON.stringify(found)).not.toMatch(/AKIA|hunter2/);
  });

  it('finds nothing in empty files', () => expect(parseAwsProfiles('', '')).toEqual([]));
});

describe('gh auth status', () => {
  it('reads accounts and the active one', () => {
    const text = [
      'github.com',
      '  ✓ Logged in to github.com account octocat (keyring)',
      '  - Active account: true',
      '  - Git operations protocol: https',
      '  ✓ Logged in to github.com account work-bot (keyring)',
      '  - Active account: false',
    ].join('\n');
    expect(parseGhStatus(text)).toEqual({ accounts: [{ host: 'github.com', user: 'octocat' }, { host: 'github.com', user: 'work-bot' }], active: 'octocat' });
    expect(parseGhStatus('You are not logged into any GitHub hosts.')).toEqual({ accounts: [], active: null });
    expect(parseGhStatus('github.com\n  ✓ Logged in to github.com as old-user (oauth_token)').active).toBe('old-user');
  });
});

describe('finding and installing', () => {
  it('looks on PATH and in the folders installers use', () => {
    const files = new Set([path.join('/opt/homebrew/bin', 'kubectl')]);
    const exists = (file: string) => files.has(file);
    expect(findBinary('kubectl', { env: { PATH: '/nowhere' }, platform: 'darwin', exists })).toBe(path.join('/opt/homebrew/bin', 'kubectl'));
    expect(findBinary('aws', { env: { PATH: '/nowhere' }, platform: 'darwin', exists })).toBeNull();
  });

  it('uses winget on Windows and Homebrew elsewhere, and hands over the manual command when there is none', () => {
    const win = installPlan('kubectl', 'win32', (binary) => binary === 'winget');
    expect(win).toMatchObject({ available: true, manager: 'winget', command: 'winget' });
    expect(win.args).toEqual(expect.arrayContaining(['install', '--id', 'Kubernetes.kubectl']));
    expect(installPlan('gh', 'win32', () => false)).toEqual({ available: false, manual: 'winget install --id GitHub.cli -e' });
    expect(installPlan('aws', 'darwin', (binary) => binary === 'brew')).toMatchObject({ available: true, manager: 'Homebrew', args: ['install', 'awscli'] });
    expect(installPlan('kubectl', 'linux', () => false)).toEqual({ available: false, manual: 'sudo snap install kubectl --classic' });
  });
});
