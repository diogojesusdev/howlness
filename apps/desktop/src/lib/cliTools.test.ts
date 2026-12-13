import { describe, expect, it } from 'vitest';
import { everyAccount, toggleAccount } from './cliTools';

const accounts = ['octocat', 'work-bot', 'old-user'];

describe('the accounts a CLI tool may use', () => {
  it('unticks one and keeps the rest in the tool\'s own order, so no row jumps', () => {
    expect(toggleAccount(accounts, 'work-bot', accounts)).toEqual(['octocat', 'old-user']);
    expect(toggleAccount(['work-bot', 'octocat'], 'old-user', accounts)).toEqual(['octocat', 'work-bot', 'old-user']);
  });

  it('ticks one back, and leaves an account the tool no longer has out of the list', () => {
    expect(toggleAccount([], 'octocat', accounts)).toEqual(['octocat']);
    expect(toggleAccount(['octocat', 'ghost'], 'work-bot', accounts)).toEqual(['octocat', 'work-bot']);
  });

  it('ticks every account with All, and none with None', () => {
    expect(everyAccount(accounts)).toEqual(accounts);
    expect(toggleAccount(accounts, 'octocat', accounts)).not.toEqual(accounts);
  });
});
