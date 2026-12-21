import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { changeJiraLink } from './openspec/changeLinks';

const rail = readFileSync(new URL('./components/ScopeRail.svelte', import.meta.url), 'utf8');

describe('the Jira button on a rail change group', () => {
  it('uses the shared change Jira link, so only a named key with a Jira site gives one', () => {
    expect(changeJiraLink('sprint-127965', 'https://jira.example.com')).toMatchObject({
      icon: 'jira', url: 'https://jira.example.com/browse/SPRINT-127965', label: 'Open Jira issue SPRINT-127965',
    });
    // No Jira site, a plain change name with no key, or nothing at all: no link, so no button.
    expect(changeJiraLink('sprint-127965', null)).toBeNull();
    expect(changeJiraLink('add-dark-mode', 'https://jira.example.com')).toBeNull();
  });

  it('renders the button beside the group + button, skips Other, and opens the link without picking the group', () => {
    expect(rail).toContain("import { changeJiraLink } from '../openspec/changeLinks';");
    expect(rail).toContain("group.key !== OTHER_GROUP ? changeJiraLink(group.key, store.app?.settings.jiraBaseUrl ?? null) : null");
    expect(rail).toContain('class="hz-group-jira" aria-label={jira.label} data-tip-immediate data-tip={jira.title}');
    expect(rail).toContain('onclick={(event) => { event.stopPropagation(); void openExternal(jira.url); }}');
    expect(rail).toContain('<Icon name={jira.icon} size={12} />');
    // Same compact size and hover treatment as the + button, and no native title.
    expect(rail).toMatch(/\.hz-group-new, \.hz-group-jira \{[^}]*width: 20px; height: 18px;[^}]*color: var\(--faint\);/);
    expect(rail).not.toMatch(/class="hz-group-jira"[^>]*\stitle=/);
  });
});
