import { describe, expect, it } from 'vitest';
import { checkLink, failingChecks, prTargetFromUrl } from './prChecks';

describe('failing checks of a pull request', () => {
  it('keeps what failed, and leaves out what passed, was skipped or still runs', () => {
    const checks = [
      { name: 'unit', state: 'SUCCESS' }, { name: 'e2e', state: 'FAILURE', url: 'https://github.com/acme/web/actions/runs/1/job/2' },
      { name: 'lint', state: 'in_progress' }, { name: 'docs', state: 'SKIPPED' }, { name: 'deploy', state: 'TIMED_OUT' }, { name: 'scan', state: 'cancelled' },
    ];
    expect(failingChecks(checks).map((check) => check.name)).toEqual(['e2e', 'deploy', 'scan']);
  });

  it('opens only web addresses a check reports', () => {
    expect(checkLink({ name: 'e2e', state: 'FAILURE', url: 'https://github.com/acme/web/actions/runs/1/job/2' })).toBe('https://github.com/acme/web/actions/runs/1/job/2');
    expect(checkLink({ name: 'x', state: 'FAILURE', url: 'javascript:alert(1)' })).toBeNull();
    expect(checkLink({ name: 'x', state: 'FAILURE' })).toBeNull();
  });

  it('reads the pull request out of its GitHub address, on any host', () => {
    expect(prTargetFromUrl('https://github.com/acme/web-ui/pull/36')).toEqual({ kind: 'pr', host: 'github.com', repo: 'acme/web-ui', number: 36 });
    expect(prTargetFromUrl('https://GHE.example.net/team/api/pull/7/checks')).toEqual({ kind: 'pr', host: 'ghe.example.net', repo: 'team/api', number: 7 });
    expect(prTargetFromUrl('https://github.com/acme/web-ui/issues/36')).toBeNull();
    expect(prTargetFromUrl(null)).toBeNull();
  });
});
