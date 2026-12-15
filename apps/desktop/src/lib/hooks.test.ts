import { describe, expect, it } from 'vitest';
import type { HookInfo } from '@howlness/protocol';
import { blankHook, brainstormPrompt, groupHooks, scopeLine, splitOpenSpec } from './hooks';

const hook = (name: string, on: string, extra: Partial<HookInfo> = {}): HookInfo => ({
  ...blankHook(),
  name,
  triggers: [{ on: on as HookInfo['triggers'][number]['on'] }],
  actions: ['notify'],
  id: name.toLowerCase(),
  path: `/h/${name}.hook.md`,
  errors: [],
  ...extra,
});

describe('agentic hooks tab', () => {
  it('groups hooks in the order a session meets them, under their first trigger', () => {
    const groups = groupHooks([hook('Notify', 'after-agent-output'), hook('Guard', 'before-tool-call'), hook('Boot', 'session-start')]);
    expect(groups.map((group) => [group.id, group.hooks.map((item) => item.name)])).toEqual([
      ['session', ['Boot']],
      ['tools', ['Guard']],
      ['output', ['Notify']],
    ]);
  });

  it('keeps the OpenSpec hooks apart from the rest, in their own order', () => {
    const split = splitOpenSpec([hook('Guard', 'before-tool-call', { tag: 'coding' }), hook('Validate', 'openspec-after-step', { tag: 'openspec' }), hook('Notify', 'after-agent-output'), hook('Archive', 'openspec-before-step', { tag: 'openspec' })]);
    expect(split.general.map((item) => item.name)).toEqual(['Guard', 'Notify']);
    expect(split.openspec.map((item) => item.name)).toEqual(['Validate', 'Archive']);
  });

  it('lists a hook with problems on its own, first', () => {
    const groups = groupHooks([hook('Guard', 'before-tool-call'), hook('Broken', 'before-tool-call', { errors: ['Unknown trigger'] })]);
    expect(groups.map((group) => [group.id, group.hooks.map((item) => item.name)])).toEqual([['problems', ['Broken']], ['tools', ['Guard']]]);
  });

  it('filters by name and trigger label', () => {
    const list = [hook('Guard', 'before-tool-call'), hook('Notify', 'after-agent-output')];
    expect(groupHooks(list, 'tool call').flatMap((group) => group.hooks.map((item) => item.name))).toEqual(['Guard']);
  });

  it('says where a hook runs in one short line', () => {
    expect(scopeLine({ mode: 'all' })).toBe('Everywhere');
    expect(scopeLine({ mode: 'include', repos: ['github.com/a/b', 'github.com/a/c', 'github.com/a/d'] })).toBe('Only github.com/a/b, github.com/a/c +1');
    expect(scopeLine({ mode: 'exclude', folders: ['C:\\work\\scratch'] })).toBe('All but scratch');
  });

  it('turns an empty brainstorm box into a question, not a guess', () => {
    const prompt = brainstormPrompt({ when: 'before a commit', what: '', extra: '' });
    expect(prompt).toContain('**When it should run:** before a commit');
    expect(prompt).toContain('**What it should do:** not sure yet');
    expect(prompt).toContain('agentic-hooks skill');
  });
});
