import { describe, expect, it } from 'vitest';
import { JiraRefs } from '../src/jira-refs.js';

function make(response: { ok: boolean; status: number; body?: unknown }, over: { base?: string | null; token?: string } = {}) {
  let calls = 0;
  let time = 0;
  const urls: string[] = [];
  const refs = new JiraRefs({
    base: () => ('base' in over ? over.base : 'https://jira.example.com/'),
    token: () => ('token' in over ? over.token : 'secret'),
    now: () => time,
    fetcher: async (url) => { calls++; urls.push(url); return { ok: response.ok, status: response.status, json: async () => response.body }; },
  });
  return { refs, calls: () => calls, urls: () => urls, advance: (ms: number) => { time += ms; } };
}

describe('JiraRefs', () => {
  it('fetches the title and status, then serves it from the cache', async () => {
    const t = make({ ok: true, status: 200, body: { fields: { summary: 'Fix it', status: { name: 'In Progress' }, description: null } } });
    const first = await t.refs.get('PROJ-1');
    expect(first).toMatchObject({ key: 'PROJ-1', title: 'Fix it', status: 'In Progress', acceptanceCriteria: null });
    expect(t.urls()[0]).toContain('expand=names');
    await t.refs.get('PROJ-1');
    expect(t.calls()).toBe(1);
    t.advance(31 * 60 * 1000);
    await t.refs.get('PROJ-1');
    expect(t.calls()).toBe(2);
  });

  it('caches a failure briefly', async () => {
    const t = make({ ok: false, status: 404 });
    await expect(t.refs.get('PROJ-2')).rejects.toThrow();
    await expect(t.refs.get('PROJ-2')).rejects.toThrow();
    expect(t.calls()).toBe(1);
    t.advance(61 * 1000);
    await expect(t.refs.get('PROJ-2')).rejects.toThrow();
    expect(t.calls()).toBe(2);
  });

  it('rejects a bad key, a missing token and a missing base without calling Jira', async () => {
    const bad = make({ ok: true, status: 200, body: {} });
    await expect(bad.refs.get('not a key')).rejects.toThrow();
    const noToken = make({ ok: true, status: 200, body: {} }, { token: undefined });
    await expect(noToken.refs.get('PROJ-3')).rejects.toThrow();
    const noBase = make({ ok: true, status: 200, body: {} }, { base: null });
    await expect(noBase.refs.get('PROJ-3')).rejects.toThrow();
    expect(bad.calls() + noToken.calls() + noBase.calls()).toBe(0);
  });

  it('reads acceptance criteria from a field Jira names, flattening its rich text', async () => {
    const t = make({ ok: true, status: 200, body: {
      names: { customfield_10001: 'Acceptance Criteria' },
      fields: { summary: 'Price the booking', customfield_10001: { type: 'doc', content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'The booking shows the price.' }] },
        { type: 'bulletList', content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Taxes are included.' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A discount is applied.' }] }] },
        ] },
      ] } },
    } });
    const info = await t.refs.get('PROJ-4');
    expect(info.acceptanceCriteria).toBe('The booking shows the price.\n- Taxes are included.\n- A discount is applied.');
  });

  it('reads an HTML acceptance-criteria field and falls back to the description heading', async () => {
    const html = make({ ok: true, status: 200, body: {
      names: { customfield_10002: 'AC' },
      fields: { summary: 'Fix it', customfield_10002: '<p>One</p><ul><li>Two</li><li>Three</li></ul>' },
    } });
    expect((await html.refs.get('PROJ-5')).acceptanceCriteria).toBe('One\n- Two\n- Three');

    const description = make({ ok: true, status: 200, body: {
      fields: { summary: 'Fix it', description: 'Context for the change.\n\nAcceptance Criteria:\n- It works\n- It stays fast\n\nNotes: keep it small' },
    } });
    expect((await description.refs.get('PROJ-6')).acceptanceCriteria).toBe('- It works\n- It stays fast');
    expect((await description.refs.get('PROJ-6')).description).toContain('Context for the change.');
  });

  it('reads Jira again on "try again" instead of serving a remembered failure', async () => {
    const t = make({ ok: false, status: 500 });
    await expect(t.refs.get('PROJ-7')).rejects.toThrow();
    await expect(t.refs.get('PROJ-7')).rejects.toThrow();
    expect(t.calls()).toBe(1);
    await expect(t.refs.get('PROJ-7', { refresh: true })).rejects.toThrow();
    expect(t.calls()).toBe(2);
  });
});
