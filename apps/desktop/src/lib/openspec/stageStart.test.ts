import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import { postStage } from './stageStart';

const off = () => new ApiError('This workspace is not allowed to open pull requests.', 409, 'pull-requests-off');

describe('starting Open PR without the permission', () => {
  it('asks once, allows it for this workspace only and starts', async () => {
    let allowed = false;
    const post = vi.fn(async (path: string) => {
      if (path.endsWith('/capabilities')) { allowed = true; return {}; }
      if (!allowed) throw off();
      return { session: { id: 's1' } };
    });
    const ask = vi.fn(async () => true);
    const session = await postStage({ post } as never, 'store', 'add-login', 'Open PR', {}, ask);
    expect(session.id).toBe('s1');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/api/scopes/store/capabilities', { kind: 'cli', ids: ['gh'], value: 'read-write' });
  });

  it('changes nothing after a no, and never asks for another refusal', async () => {
    const post = vi.fn(async () => { throw off(); });
    await expect(postStage({ post } as never, 'store', 'a', 'Open PR', {}, async () => false)).rejects.toThrow('not allowed to open pull requests');
    expect(post).toHaveBeenCalledTimes(1);
    const ask = vi.fn(async () => true);
    await expect(postStage({ post: async () => { throw new ApiError('Apply is already running', 409); } } as never, 'store', 'a', 'Apply', {}, ask)).rejects.toThrow('already running');
    expect(ask).not.toHaveBeenCalled();
  });
});
