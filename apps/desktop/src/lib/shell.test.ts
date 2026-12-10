import { describe, expect, it } from 'vitest';
import { splitRepoInput } from './shell';

describe('splitRepoInput', () => {
  const expected = { host: 'atc-github.azure.cloud.bmw', repo: 'PRICE/price-commons' };

  it('reads a pasted web or clone URL', () => {
    expect(splitRepoInput('https://atc-github.azure.cloud.bmw/PRICE/price-commons')).toEqual(expected);
    expect(splitRepoInput('  https://atc-github.azure.cloud.bmw/PRICE/price-commons.git  ')).toEqual(expected);
    expect(splitRepoInput('https://user@atc-github.azure.cloud.bmw/PRICE/price-commons/')).toEqual(expected);
    expect(splitRepoInput('https://atc-github.azure.cloud.bmw/PRICE/price-commons/tree/main/src')).toEqual(expected);
    expect(splitRepoInput('https://atc-github.azure.cloud.bmw/PRICE/price-commons/pull/12')).toEqual(expected);
    expect(splitRepoInput('git clone https://atc-github.azure.cloud.bmw/PRICE/price-commons.git')).toEqual(expected);
  });

  it('reads ssh and scp remotes', () => {
    expect(splitRepoInput('git@atc-github.azure.cloud.bmw:PRICE/price-commons.git')).toEqual(expected);
    expect(splitRepoInput('ssh://git@atc-github.azure.cloud.bmw:22/PRICE/price-commons.git')).toEqual(expected);
  });

  it('keeps the port of a web URL, not of an ssh one', () => {
    expect(splitRepoInput('https://ghe.example:8443/o/r')).toEqual({ host: 'ghe.example:8443', repo: 'o/r' });
    expect(splitRepoInput('ssh://git@ghe.example:2222/o/r')).toEqual({ host: 'ghe.example', repo: 'o/r' });
  });

  it('still reads host/owner/name and owner/name', () => {
    expect(splitRepoInput('atc-github.azure.cloud.bmw/PRICE/price-commons')).toEqual(expected);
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
