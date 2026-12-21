import { describe, expect, it } from 'vitest';
import { repoSearchOf, splitRepoInput } from './shell';

describe('splitRepoInput', () => {
  const expected = { host: 'ghe.example.com', repo: 'ACME/acme-commons' };

  it('reads a pasted web or clone URL', () => {
    expect(splitRepoInput('https://ghe.example.com/ACME/acme-commons')).toEqual(expected);
    expect(splitRepoInput('  https://ghe.example.com/ACME/acme-commons.git  ')).toEqual(expected);
    expect(splitRepoInput('https://user@ghe.example.com/ACME/acme-commons/')).toEqual(expected);
    expect(splitRepoInput('https://ghe.example.com/ACME/acme-commons/tree/main/src')).toEqual(expected);
    expect(splitRepoInput('https://ghe.example.com/ACME/acme-commons/pull/12')).toEqual(expected);
    expect(splitRepoInput('git clone https://ghe.example.com/ACME/acme-commons.git')).toEqual(expected);
  });

  it('reads ssh and scp remotes', () => {
    expect(splitRepoInput('git@ghe.example.com:ACME/acme-commons.git')).toEqual(expected);
    expect(splitRepoInput('ssh://git@ghe.example.com:22/ACME/acme-commons.git')).toEqual(expected);
  });

  it('keeps the port of a web URL, not of an ssh one', () => {
    expect(splitRepoInput('https://ghe.example:8443/o/r')).toEqual({ host: 'ghe.example:8443', repo: 'o/r' });
    expect(splitRepoInput('ssh://git@ghe.example:2222/o/r')).toEqual({ host: 'ghe.example', repo: 'o/r' });
  });

  it('still reads host/owner/name and owner/name', () => {
    expect(splitRepoInput('ghe.example.com/ACME/acme-commons')).toEqual(expected);
    expect(splitRepoInput('github.com/acme/service.git')).toEqual({ host: 'github.com', repo: 'acme/service' });
    expect(splitRepoInput('ghe.example:8443/o/r')).toEqual({ host: 'ghe.example:8443', repo: 'o/r' });
    expect(splitRepoInput('acme/service')).toEqual({ host: '', repo: 'acme/service' });
  });

  it('refuses what is not a repo', () => {
    for (const bad of ['', 'service', 'https://github.com/acme', 'https://github.com/', 'git@github.com:acme', 'a/b/c/d', 'not a url/x y', 'https://']) {
      expect(splitRepoInput(bad), bad).toBeNull();
    }
  });
});

describe('repoSearchOf', () => {
  const hosts = ['github.com', 'ghe.example.com'];

  it('takes the host from a URL or from a known host followed by a slash', () => {
    expect(repoSearchOf('https://ghe.example.com/ACME/acme-commons', hosts)).toEqual({ host: 'ghe.example.com', query: 'ACME/acme-commons' });
    expect(repoSearchOf('ghe.example.com/ACME/acm', hosts)).toEqual({ host: 'ghe.example.com', query: 'ACME/acm' });
    expect(repoSearchOf('ghe.example.com/ACME', hosts)).toEqual({ host: 'ghe.example.com', query: 'ACME' });
    expect(repoSearchOf('https://ghe.example.com/', hosts)).toEqual({ host: 'ghe.example.com', query: '' });
  });

  it('searches every host when the text names none', () => {
    expect(repoSearchOf('', hosts)).toEqual({ host: '', query: '' });
    expect(repoSearchOf('  widget-com ', hosts)).toEqual({ host: '', query: 'widget-com' });
    expect(repoSearchOf('ACME/acm', hosts)).toEqual({ host: '', query: 'ACME/acm' });
  });
});
