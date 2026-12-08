import { describe, expect, it } from 'vitest';
import { findSecret, nameFrom } from './secretDetect';

/**
 * The paste guard: a message that looks like it holds a credential is held back
 * until the user stores it by name or says it is not one. Matching too much
 * would nag on ordinary text, so only known shapes and assignments count.
 */
describe('secret detection', () => {
  it('finds a GitHub token', () => {
    const token = `ghp_${'a'.repeat(36)}`;
    expect(findSecret(`here it is ${token} ok`)).toEqual({ value: token, name: 'GITHUB_TOKEN' });
  });

  it('finds an AWS access key', () => {
    expect(findSecret('key AKIAIOSFODNN7EXAMPLE here')).toEqual({ value: 'AKIAIOSFODNN7EXAMPLE', name: 'AWS_ACCESS_KEY_ID' });
  });

  it('finds a private key block', () => {
    const block = '-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----';
    expect(findSecret(block)?.name).toBe('PRIVATE_KEY');
  });

  it('finds a token assigned to a name, and uses the name', () => {
    expect(findSecret('MY_TOKEN=abc123456789')).toEqual({ value: 'abc123456789', name: 'MY_TOKEN' });
    expect(findSecret('GITHUB_TOKEN=ghp_' + 'b'.repeat(36))?.name).toBe('GITHUB_TOKEN');
  });

  it('does not call a placeholder a secret', () => {
    expect(findSecret('MY_TOKEN=$MY_TOKEN_VALUE')).toBeNull();
    expect(findSecret('PASSWORD=<your password>')).toBeNull();
    expect(findSecret('API_KEY=xxxxxxxxxxxx')).toBeNull();
  });

  it('leaves ordinary prose alone', () => {
    expect(findSecret('please fix the login bug and then push')).toBeNull();
    expect(findSecret('')).toBeNull();
  });
});

describe('secret names', () => {
  it('derives an environment-variable name from what it found', () => {
    expect(nameFrom('github token')).toBe('GITHUB_TOKEN');
    expect(nameFrom('my-api-key')).toBe('MY_API_KEY');
  });

  it('never starts a name with a digit', () => {
    expect(nameFrom('123abc')).toBe('SECRET_123ABC');
  });
});
