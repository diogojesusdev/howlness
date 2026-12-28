import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetLearnedJira } from '../chips';
import { changeJiraLink, changeLinks } from './changeLinks';

beforeEach(() => resetLearnedJira());

describe('changeJiraLink', () => {
  it('links the Jira issue when the change name carries a key and a Jira site is set', () => {
    // A picked change uses its name, active or archived: `proj-42` is PROJ-42.
    expect(changeJiraLink('proj-42', 'https://jira.example.com/')).toEqual({
      icon: 'jira', url: 'https://jira.example.com/browse/PROJ-42',
      label: 'Open Jira issue PROJ-42', title: 'Open PROJ-42 on Jira in your browser',
    });
    expect(changeJiraLink('PROJ-123-add-thing', 'https://jira.example.com')).toEqual(changeJiraLink('proj-123-add-thing', 'https://jira.example.com'));
  });

  it('is null without a Jira site, a key in the change name, or a picked change', () => {
    expect(changeJiraLink('proj-42', null)).toBeNull();
    expect(changeJiraLink('add-dark-mode', 'https://jira.example.com')).toBeNull();
    expect(changeJiraLink('2026-11-30-add-dark-mode', 'https://jira.example.com')).toBeNull();
    expect(changeJiraLink(null, 'https://jira.example.com')).toBeNull();
    expect(changeJiraLink(undefined, 'https://jira.example.com')).toBeNull();
  });

  it('reads the plain change name and an archived change\'s dated folder id alike', () => {
    const plain = changeJiraLink('proj-42', 'https://jira.example.com');
    expect(changeJiraLink('2026-12-21-proj-42', 'https://jira.example.com')).toEqual(plain);
    expect(changeJiraLink('2026-12-21-PROJ-42-finalise-packages', 'https://jira.example.com')).toEqual(plain);
  });

  it('is the same link the OpenSpec Overview header draws for that change', () => {
    expect(changeLinks({ change: 'PROJ-123-add-thing', jiraBase: 'https://jira.example.com' }))
      .toEqual([changeJiraLink('PROJ-123-add-thing', 'https://jira.example.com')]);
  });

  it('is shown in the workspace top bar for the picked change name, beside the other header actions', () => {
    const page = readFileSync(new URL('../components/ScopePage.svelte', import.meta.url), 'utf8');
    expect(page).toContain('changeJiraLink(sourceChangeLabel, store.app?.settings.jiraBaseUrl ?? null)');
    expect(page).toContain('icon={jiraLink.icon} label={jiraLink.label} title={jiraLink.title} onclick={() => openExternal(jiraLink.url)}');
    // The label is the picked change's name (without an archive date), the same change the top bar's picker shows.
    expect(page).toContain(".find((change) => change.id === sourceChange)?.name");
  });

  it('uses the plain change name in the OpenSpec Overview header, active or archived', () => {
    const column = readFileSync(new URL('./ChangeGraphColumn.svelte', import.meta.url), 'utf8');
    // `detail.name` is the plain `proj-42`; `detail.id` of an archived change is its dated folder id.
    expect(column).toContain("changeLinks({ change: detail?.name ?? change ?? ''");
    expect(column).toContain('icon={link.icon} label={link.label} title={link.title} onclick={() => void openExternal(link.url)}');
  });
});

describe('changeLinks', () => {
  it('links the Jira issue when the change id carries a key and a Jira site is set', () => {
    expect(changeLinks({ change: 'PROJ-123-add-thing', jiraBase: 'https://jira.example.com/' })).toEqual([
      { icon: 'jira', url: 'https://jira.example.com/browse/PROJ-123', label: 'Open Jira issue PROJ-123', title: 'Open PROJ-123 on Jira in your browser' },
    ]);
  });

  it('leaves the Jira link out without a Jira site or without a key in the change id', () => {
    expect(changeLinks({ change: 'PROJ-123-add-thing', jiraBase: null })).toEqual([]);
    expect(changeLinks({ change: 'add-dark-mode', jiraBase: 'https://jira.example.com' })).toEqual([]);
  });

  it('has no icon for the specs repo\'s pull request: the graph\'s specs lane shows it', () => {
    const column = readFileSync(new URL('./ChangeGraphColumn.svelte', import.meta.url), 'utf8');
    expect(column).not.toContain('specsPr');
  });
});