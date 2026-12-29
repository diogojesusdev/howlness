import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { LocalEnvService } from '@howlness/protocol';
import { envServiceTip, envServiceUrl } from './envText';

const service = (extra: Partial<LocalEnvService>): LocalEnvService => ({
  name: 'api', status: 'running', remote: false, url: 'http://127.0.0.1:8080/', detail: '', ...extra,
} as LocalEnvService);

describe('envServiceUrl', () => {
  it('offers the address of a running or unhealthy local service, and of any remote one', () => {
    expect(envServiceUrl(service({}))).toBe('http://127.0.0.1:8080/');
    expect(envServiceUrl(service({ status: 'unhealthy' }))).toBe('http://127.0.0.1:8080/');
    expect(envServiceUrl(service({ remote: true, status: 'unknown', url: 'https://api.test/' }))).toBe('https://api.test/');
  });

  it('offers nothing for a local service that is not up, or has no web address', () => {
    for (const status of ['stopped', 'starting', 'unknown'] as const) expect(envServiceUrl(service({ status }))).toBeNull();
    expect(envServiceUrl(service({ url: undefined }))).toBeNull();
    expect(envServiceUrl(service({ url: 'javascript:alert(1)' }))).toBeNull();
    expect(envServiceUrl(service({ url: 'file:///etc/passwd', remote: true }))).toBeNull();
  });
});

describe('envServiceTip', () => {
  it('says the address, and that a click opens it only when it is a link', () => {
    expect(envServiceTip(service({}))).toContain('Click to open http://127.0.0.1:8080/');
    expect(envServiceTip(service({ status: 'stopped' }))).toContain('Address: http://127.0.0.1:8080/');
    expect(envServiceTip(service({ url: undefined }))).not.toMatch(/Address|Click to open/);
  });
});

describe('the lane card services', () => {
  it('open a live address through the shell, not by navigating, and leave the others plain', () => {
    const source = readFileSync(new URL('./ChangeRepos.svelte', import.meta.url), 'utf8');
    const snippet = source.slice(source.indexOf('{#snippet laneEnvSvcs'), source.indexOf('{/snippet}', source.indexOf('{#snippet laneEnvSvcs')));
    expect(snippet).toContain('{@const url = envServiceUrl(service)}');
    expect(snippet).toContain('onclick={(event) => { event.preventDefault(); void openExternal(url); }}');
    expect(snippet).toContain('<span class="os-repo-envsvc" data-service');
  });
});
