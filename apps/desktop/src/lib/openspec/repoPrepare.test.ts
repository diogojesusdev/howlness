import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string): string => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');

describe('per-repo Create worktree in the Code section', () => {
  it('shows a borderless two-line Create worktree button only on a missing repo card, calls the per-repo endpoint and explains its steps', () => {
    const source = read('ChangeRepos.svelte');
    expect(source).toMatch(/\{#if target\.state === 'missing'\}\s*<Button immediate size="sm" quiet class="os-repo-prepare"/);
    expect(source).toContain('aria-label={`Create worktree for ${nameOf(target)}`}');
    expect(source).toContain('<span class="os-repo-prepare-label"><span>Create</span><span>worktree</span></span>');
    expect(source).not.toContain('>Prepare</Button>');
    expect(source).toContain('title={prepareTip(target, repos!.branch)}');
    expect(source).toContain('const result = await prepareRepos(scopeId, change, target.name);');
    // The hover text is the engine's plan for that target, one action per line.
    expect(source).toContain('const steps = target.prepareSteps ?? [];');
    expect(source).toContain('return steps.length ? steps.join(\'\\n\')');
    expect(source).toContain('Create the worktree of ${nameOf(target)} on ${branch} and check out the branch');
    // The old shared Prepare N repos button below the graph is gone.
    expect(source).not.toContain('prepareButton');
    expect(source).not.toContain('Prepare {repos.missing');
    expect(source).not.toContain('repos.missing > 0');
  });

  it('keeps the repo name whole in the card head and wraps the rest instead', () => {
    const source = read('ChangeRepos.svelte');
    expect(source).toContain('.os-repo-head { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 4px;');
    expect(source).toContain('.os-repo-head .ws-env-repo-name { flex: 0 1 auto; min-width: 0; max-width: 100%; white-space: normal; overflow: visible; overflow-wrap: anywhere; text-overflow: clip; }');
  });

  it('sends the optional repo name to the prepare route and keeps the all-repos call working', () => {
    const api = read('openspec.svelte.ts');
    expect(api).toContain('export async function prepareRepos(scopeId: string, change: string, name?: string): Promise<PrepareReposResult>');
    expect(api).toContain('name ? { name } : {}');
  });
});
