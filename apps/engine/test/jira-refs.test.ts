import { describe, expect, it } from 'vitest';
import { JiraRefs } from '../src/jira-refs.js';

function make(response: { ok: boolean; status: number; body?: unknown }, over: { base?: string | null; token?: string } = {}) {
  let calls = 0;
  let time = 0;
  const refs = new JiraRefs({
    base: () => ('base' in over ? over.base : 'https://jira.example.com/'),
    token: () => ('token' in over ? over.token : 'secret'),
    now: () => time,
    fetcher: async () => { calls++; return { ok: response.ok, status: response.status, json: async () => response.body }; },
  });
  return { refs, calls: () => calls, advance: (ms: number) => { time += ms; } };
}

describe('JiraRefs', () => {
  it('fetches the title and status, then serves it from the cache', async () => {
    const t = make({ ok: true, status: 200, body: { fields: { summary: 'Fix it', status: { name: 'In Progress' } } } });
    const first = await t.refs.get('SPRINT-1');
    expect(first).toMatchObject({ key: 'SPRINT-1', title: 'Fix it', status: 'In Progress' });
    await t.refs.get('SPRINT-1');
    expect(t.calls()).toBe(1);
    t.advance(31 * 60 * 1000);
    await t.refs.get('SPRINT-1');
    expect(t.calls()).toBe(2);
  });

  it('caches a failure briefly', async () => {
    const t = make({ ok: false, status: 404 });
    await expect(t.refs.get('SPRINT-2')).rejects.toThrow();
    await expect(t.refs.get('SPRINT-2')).rejects.toThrow();
    expect(t.calls()).toBe(1);
    t.advance(61 * 1000);
    await expect(t.refs.get('SPRINT-2')).rejects.toThrow();
    expect(t.calls()).toBe(2);
  });

  it('rejects a bad key, a missing token and a missing base without calling Jira', async () => {
    const bad = make({ ok: true, status: 200, body: {} });
    await expect(bad.refs.get('not a key')).rejects.toThrow();
    const noToken = make({ ok: true, status: 200, body: {} }, { token: undefined });
    await expect(noToken.refs.get('SPRINT-3')).rejects.toThrow();
    const noBase = make({ ok: true, status: 200, body: {} }, { base: null });
    await expect(noBase.refs.get('SPRINT-3')).rejects.toThrow();
    expect(bad.calls() + noToken.calls() + noBase.calls()).toBe(0);
  });
});
