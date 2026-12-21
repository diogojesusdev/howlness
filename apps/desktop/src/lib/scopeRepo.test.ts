import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scopeRepoWeb } from './scopeRepo';

describe('workspace repository web link', () => {
  it('offers the repository of a repo scope from the scope itself, even before the git read', () => {
    expect(scopeRepoWeb({ kind: 'repo', host: 'github.com', repo: 'acme/app' }, null)).toEqual({
      host: 'github.com',
      repo: 'acme/app',
      url: 'https://github.com/acme/app',
      label: 'Open github.com/acme/app on the web',
    });
  });

  it('offers the repository of a repo scope even when the git read failed', () => {
    const link = scopeRepoWeb(
      { kind: 'repo', host: 'github.com', repo: 'acme/app' },
      { error: 'not a git repository' },
    );
    expect(link?.url).toBe('https://github.com/acme/app');
  });

  it('falls back to the checkout remote of a repo scope that has no host/repo of its own', () => {
    const link = scopeRepoWeb({ kind: 'repo' }, { host: 'github.com', repo: 'acme/app' });
    expect(link?.url).toBe('https://github.com/acme/app');
  });

  it('offers the origin of a folder workspace from the git read', () => {
    const link = scopeRepoWeb({ kind: 'folder' }, { host: 'github.com', repo: 'acme/specs' });
    expect(link).toEqual({
      host: 'github.com',
      repo: 'acme/specs',
      url: 'https://github.com/acme/specs',
      label: 'Open github.com/acme/specs on the web',
    });
  });

  it('uses a GitHub Enterprise host from the folder origin', () => {
    expect(scopeRepoWeb({ kind: 'folder' }, { host: 'github.acme.test', repo: 'team/tools' })?.url)
      .toBe('https://github.acme.test/team/tools');
  });

  it('offers nothing for a folder with no origin', () => {
    expect(scopeRepoWeb({ kind: 'folder' }, { host: null, repo: null })).toBeNull();
    expect(scopeRepoWeb({ kind: 'folder' }, null)).toBeNull();
    expect(scopeRepoWeb({ kind: 'folder' }, undefined)).toBeNull();
  });

  it('offers nothing for a folder whose git read failed, even if a host were carried', () => {
    expect(scopeRepoWeb({ kind: 'folder' }, { host: 'github.com', repo: 'acme/specs', error: 'git failed' })).toBeNull();
  });

  it('offers nothing for a folder whose own host/repo exist without a checkout origin', () => {
    expect(scopeRepoWeb({ kind: 'folder', host: 'github.com', repo: 'acme/specs' }, null)).toBeNull();
  });

  it('ignores values that do not parse as host + owner/name', () => {
    const folder = { kind: 'folder' as const };
    expect(scopeRepoWeb(folder, { host: 'github.com', repo: null })).toBeNull();
    expect(scopeRepoWeb(folder, { host: null, repo: 'acme/specs' })).toBeNull();
    expect(scopeRepoWeb(folder, { host: 'github.com', repo: 'specs' })).toBeNull();
    expect(scopeRepoWeb(folder, { host: 'github.com', repo: 'acme/specs/extra' })).toBeNull();
    expect(scopeRepoWeb(folder, { host: 'bad host', repo: 'acme/specs' })).toBeNull();
    expect(scopeRepoWeb(folder, { host: 'https://github.com', repo: 'acme/specs' })).toBeNull();
    expect(scopeRepoWeb(folder, { host: '', repo: '   ' })).toBeNull();
  });

  it('normalizes a trailing .git and padding in the remote values', () => {
    expect(scopeRepoWeb({ kind: 'repo', host: 'GitHub.com', repo: ' acme/app.git ' })).toEqual({
      host: 'github.com',
      repo: 'acme/app',
      url: 'https://github.com/acme/app',
      label: 'Open github.com/acme/app on the web',
    });
  });

  it('is wired into the workspace header with the github icon', () => {
    const page = readFileSync(new URL('./components/ScopePage.svelte', import.meta.url), 'utf8');
    expect(page).toContain("import { scopeRepoWeb } from '../scopeRepo';");
    expect(page).toContain('scopeRepoWeb(scope, overview?.first ?? null)');
    expect(page).toMatch(/<IconButton quiet size="md" icon="github" label=\{repoWeb\.label\} onclick=\{\(\) => openExternal\(repoWeb\.url\)\} \/>/);
  });
});
