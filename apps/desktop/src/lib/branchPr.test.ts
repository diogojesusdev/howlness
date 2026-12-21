import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PullRequest } from '@howlness/protocol';
import { branchPrLink, sessionPrPath } from './branchPr';

const pr: PullRequest = { number: 22, title: 'Widgets', url: 'https://github.com/acme/widgets/pull/22', draft: false, state: 'OPEN' };

describe('the branch chip\'s pull request link', () => {
  it('links the branch to its PR, naming the number in the marker and the tooltip', () => {
    expect(branchPrLink({ branch: 'feature/widgets' }, pr)).toEqual({
      number: 22,
      marker: 'PR #22',
      title: 'Open PR #22 on GitHub',
      url: 'https://github.com/acme/widgets/pull/22',
    });
  });

  it('links a merged or closed PR too: what opens is the PR page, whatever its state', () => {
    expect(branchPrLink({ branch: 'feature/widgets' }, { ...pr, state: 'MERGED' })?.url).toBe(pr.url);
    expect(branchPrLink({ branch: 'feature/widgets' }, { ...pr, state: 'CLOSED' })?.title).toBe('Open PR #22 on GitHub');
  });

  it('keeps the chip plain without a PR, without a branch, or with an unusable PR', () => {
    expect(branchPrLink({ branch: 'feature/widgets' }, null)).toBeNull();
    expect(branchPrLink({ branch: 'feature/widgets' }, undefined)).toBeNull();
    expect(branchPrLink({ branch: null }, pr)).toBeNull();
    expect(branchPrLink({}, pr)).toBeNull();
    expect(branchPrLink(null, pr)).toBeNull();
    expect(branchPrLink({ branch: 'feature/widgets' }, { ...pr, number: 0 })).toBeNull();
    expect(branchPrLink({ branch: 'feature/widgets' }, { ...pr, number: 1.5 })).toBeNull();
    expect(branchPrLink({ branch: 'feature/widgets' }, { ...pr, url: '' })).toBeNull();
  });

  it('asks for the lookup keyed by session and branch, and nothing without a branch', () => {
    expect(sessionPrPath({ id: 's-1', branch: 'feature/widgets' })).toBe('/api/sessions/s-1/pr?branch=feature%2Fwidgets');
    expect(sessionPrPath({ id: 's-1', branch: null })).toBeNull();
    expect(sessionPrPath({ id: 's-1' })).toBeNull();
  });

  it('is wired into the chat header: a PR branch renders a link button with the marker and opens the PR', () => {
    const chat = readFileSync(new URL('./components/ChatView.svelte', import.meta.url), 'utf8');
    expect(chat).toContain("import { branchPrLink, sessionPrPath } from '../branchPr';");
    expect(chat).toContain('const branchLink = $derived(session ? branchPrLink(session, branchPr) : null);');
    expect(chat).toContain('class="hl-chip hl-chip-quiet hl-branch hl-branch-link" data-tip={branchLink.title} aria-label={branchLink.title}');
    expect(chat).toContain('onclick={() => void openExternal(branchLink.url)}');
    expect(chat).toContain('<span class="hl-branch-pr"><Icon name="git-pull-request" size={11} />{branchLink.marker}</span>');
    // The plain chip is still there for a branch without a PR.
    expect(chat).toContain('<Chip quiet class="hl-branch" title={`Branch ${session.branch}`}>');
  });
});
