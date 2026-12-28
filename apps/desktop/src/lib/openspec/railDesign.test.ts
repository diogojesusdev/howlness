import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Source checks for the rail's Design C structure: the Change Master banner, change line, stage ribbon and tiles. */
const read = (relative: string): string => readFileSync(new URL(relative, import.meta.url), 'utf8');

describe('the Workspaces rail change card (Design C)', () => {
  const rail = read('../components/ScopeRail.svelte');
  const lead = read('../components/LeadCard.svelte');
  const grouper = read('./rail.svelte.ts');

  it('gives each change group its archived state, total cost and stage ribbon', () => {
    expect(grouper).toContain("import { ribbonSegments } from './stageRibbon';");
    expect(grouper).toContain('changeArchived: !!archivedChange,');
    expect(grouper).toContain("hint: summary ? tasks : 'not active',");
    expect(grouper).toContain('cost: spent || null,');
    expect(grouper).toContain('stages: summary ? ribbonSegments(summary, list) : archivedChange ? ribbonSegments(archivedChange, archived) : null,');
  });

  it('keeps a row\'s leading icon while focus sits in it, hiding it only where the select checkbox shows', () => {
    const rule = rail.split('\n').find((line) => line.includes('.hz-sess-mark') && line.includes('visibility: hidden'));
    expect(rule).toBeDefined();
    expect(rule).not.toContain('focus-within');
    expect(rule).toContain('.hz-sess-pick:focus-visible');
  });

  it('folds the change meta row into the Change Master banner, before the ribbon and tiles', () => {
    const snippet = rail.indexOf('{#snippet changeGroupMeta(scope: Scope, group: RailGroup, jira: ChangeLink | null)}');
    const banner = rail.indexOf('<div class="hz-group-banner">');
    const meta = rail.indexOf('{@render changeGroupMeta(scope, group, jira)}');
    const ribbon = rail.indexOf('<div class="hz-ribbon" role="img"');
    const list = rail.indexOf('class:hz-tiles={isChange}');
    expect(snippet).toBeGreaterThan(-1);
    expect(banner).toBeGreaterThan(-1);
    expect(banner).toBeLessThan(meta);
    expect(meta).toBeLessThan(ribbon);
    expect(ribbon).toBeLessThan(list);
    expect(rail).toContain('{#snippet changeMeta()}');
    expect(lead).toContain('changeMeta?: Snippet');
    expect(lead).toContain('{@render changeMeta()}');
    expect(lead).toContain('const shownCost = $derived(master ? group?.cost ?? null : cost);');
    expect(rail).toContain('<div class="hz-change-meta">');
    expect(rail).toContain('<span class="hz-arch-pill">archived</span>');
    expect(rail).toContain('aria-label={`Stages: ${ribbonLabel(group.stages)}`}');
    expect(rail).toContain('{#each group.stages as segment (segment.name)}');
  });

  it('removes the chevron and keeps a plain folding head only for Other', () => {
    const metaSnippet = rail.slice(rail.indexOf('{#snippet changeGroupMeta'), rail.indexOf('{#snippet plainGroupHead'));
    expect(metaSnippet).toContain('<span class="hz-change-main"');
    expect(metaSnippet).not.toContain('chevron-down');
    expect(metaSnippet).not.toContain('chevron-right');
    expect(metaSnippet).not.toContain('hz-group-head');
    expect(metaSnippet).not.toContain('pickGroup');
    expect(metaSnippet).not.toContain('hz-unread-badge');
    expect(metaSnippet).toContain('onclick={(event) => { event.stopPropagation(); void openExternal(jira.url); }}');
    expect(metaSnippet).toContain('onclick={(event) => { event.stopPropagation(); startInChange(scope.id, group.key); }}');
    expect(rail).toContain('{#snippet plainGroupHead(scope: Scope, group: RailGroup, groupOpen: boolean, jira: ChangeLink | null)}');
    expect(rail).toMatch(/\{#snippet plainGroupHead[\s\S]*?pickGroup\(scope\.id, group\)[\s\S]*?chevron-down/);
    expect(rail).toContain('{@render plainGroupHead(scope, group, groupOpen, jira)}');
    expect(rail).toContain('<div class="hz-group-head-row">');
    expect(rail).not.toContain('.hz-group.hz-change-card .hz-group-head-row');
  });

  it('makes the whole Change Master card open and expand its change, with only Jira/+/⋯ stopping the click', () => {
    expect(lead).toContain('onActivate?: () => void;');
    expect(lead).toContain('async function activateCard()');
    expect(lead).toContain('onActivate?.();');
    expect(lead).toContain('onclick={() => void activateCard()}');
    expect(lead).toContain('<button type="button" class="os-lead-main"');
    expect(lead).toContain('class="os-lead-menu" role="presentation" onclick={(event) => event.stopPropagation()} onkeydown={(event) => event.stopPropagation()}');
    expect(lead).not.toMatch(/class="os-lead-right"[^>]*onclick=/);
    expect(rail).toContain('onActivate={() => openChangeCard(scope.id, group)}');
    expect(rail).toContain('function openChangeCard(scopeId: string, group: RailGroup): void {\n  const key = `${scopeId}\\n${group.key}`;\n  if (groupClosed[key]) groupClosed = { ...groupClosed, [key]: false };\n  progressView.choose(scopeId, group.key);\n}');
    expect(rail).toContain('{@const groupOpen = isChange && !!Lead ? true : !groupClosed[groupKey]}');
  });

  it('removes the Change Master Open button and renders both lead cards compactly', () => {
    expect(lead).not.toContain('os-lead-open');
    expect(lead).not.toContain('aria-hidden="true">Open<');
    expect(lead).toContain('<div class="os-lead-top">');
    expect(lead).toContain('<button type="button" class="os-lead-main"');
    expect(lead).toContain('<span class="os-lead-heading">');
    expect(lead).toContain('<div class="os-lead-meta">{@render changeMeta()}</div>');
    expect(lead).not.toContain('os-lead-go');
    expect(lead).toMatch(/\.os-lead-card\.ws-lead \{[\s\S]*?border: 0;[\s\S]*?background: transparent;/);
    expect(lead).not.toContain('linear-gradient(90deg');
  });

  it('separates workspace blocks with a hairline, with no tint or box', () => {
    expect(rail).toContain('.hz-scope-node { padding: 4px 4px 6px; }');
    expect(rail).toContain('.hz-scope-node + .hz-scope-node { border-top: 1px solid var(--border); }');
    expect(rail).toMatch(/\.hz-none \{ [^}]*border-top: 1px dashed var\(--border-strong\); \}/);
    expect(rail).toContain('.hz-scope-node, .hz-none { --slot: 23px; }');
  });

  it('lists a change session on one line: icon in the leading slot, stage, subject, then state and age', () => {
    expect(rail).not.toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(rail).not.toContain('hz-tile-sub');
    expect(rail).toContain('{@render rowGlyph(session)}');
    expect(rail).toContain('<span class="hz-sess-subject">{rowSubject(shortSubjectOf(scopeId, session) ?? \'\')}</span>');
    const line = rail.slice(rail.indexOf('{@render stageTag(scopeId, session, archived)}'));
    expect(line.indexOf('{@render stageSubject(scopeId, session)}')).toBeLessThan(line.indexOf('{@render rowTrail('));
    const trail = rail.slice(rail.indexOf('{#snippet rowTrail('));
    expect(trail.indexOf('class="hz-sess-state"')).toBeLessThan(trail.indexOf('{@render stageAge(session)}'));
  });

  it('threads sessions to their Master, only when there is one to reach', () => {
    expect(rail).toContain('class:hz-threaded={isChange && !!Lead && (groupRows.length > 0 || draftHere?.group === group.key)}');
    expect(rail).toContain('.hz-threaded { --thread: var(--lead-master); }');
    expect(rail).toContain('class:hz-bare={tile && !stage && !session.emoji}');
    expect(lead).toContain('--launched-line: var(--lead-workspace-master);');
    expect(lead).toContain('class:bead={!!stage || !!item.emoji}');
  });

  it('draws a state once: on the rows while a section is open, on its head while it is folded', () => {
    const meta = rail.slice(rail.indexOf('{#snippet changeGroupMeta'), rail.indexOf('{#snippet plainGroupHead'));
    expect(meta).not.toContain('<StateMark');
    expect(rail).toContain('{#if !groupOpen && group.state}<StateMark');
    expect(rail).toContain('{#if !showSessions}<span class="hz-scope-marks">');
    expect(rail).toContain('{#if headSummary && !noWorkspaceOpen}<StateMark');
  });

  it('keeps every session tile a full row: state mark, pick/tick, actions, rename and drag markup stay', () => {
    expect(rail).toContain('{@render sessionMenu(session, archived ? \'archived\' : \'session\', archived || stage ? null : session.title || \'Untitled session\')}');
    expect(rail).toContain('<IconButton bare action="edit" size="sm" label="Rename this session"');
    expect(rail).toContain('class:hz-sess-renaming={tile && renamingSession === session.id && !archived && !stage}');
  });

  it('names every stage in its own ink without a chip box, the official OpenSpec stages bolder', () => {
    expect(rail).toContain("import { isOpenSpecStage, stageChipClass, stageClass, stageIconName } from '../openspec/stageStyle';");
    expect(rail).toContain('class:hz-stage-official={!!stageName && isOpenSpecStage(stageName)}');
    expect(rail).toContain('class:hz-stage-official={stageOfficial}');
    expect(rail).toContain('{@const stageOfficial = !!stage && isOpenSpecStage(stage)}');
    expect(rail).not.toContain('.hz-sess-stage.stage-chip-filled { background:');
    expect(lead).toContain('class:hz-stage-official={isOpenSpecStage(stage)}');
    expect(rail).toContain('.hz-sess-stage.hz-stage-official { font-weight: 800; }');
    expect(lead).toContain('.ws-launched-row .ws-launched-stage.hz-stage-official { font-weight: 800; }');
  });

  it('shortens a subject\'s linked repo names with the OpenSpec helpers and caches the labels per change', () => {
    const repos = read('./railRepos.svelte.ts');
    expect(repos).toContain("import { fetchRepos, onOpenSpecChanged } from './openspec.svelte';");
    expect(repos).toContain('shortRepoNames(repos)');
    expect(repos).toContain('if (!this.#asked.has(key))');
    expect(rail).toContain('railRepos.names(scopeId, change)');
    expect(rail).toContain('return names ? shortSubject(subject, names) : subject;');
    expect(rail).toContain('return shortSessionTitle(session, shortNamesOf(scopeId, session));');
    expect(rail).toContain('rowSubject(shortSubjectOf(scopeId, session)');
    expect(lead).toContain('shortSessionTitle(item, item.openspec?.change ? railRepos.names(scope.id, item.openspec.change) : null)');
  });

  it('renders the Change Master as the banner and the Workspace Master as the same hero with a aligned launched block', () => {
    expect(lead).toContain('class="ws-card ws-lead os-lead-card"');
    expect(lead).toContain('class="os-lead-avatar" aria-hidden="true">◎</span>');
    expect(lead).toContain('{#if !master && block.length > 0}');
  });

  it('drops the lead cards subtitle line while keeping its info in the tooltip and accessible name', () => {
    expect(lead).not.toContain('os-lead-sub');
    expect(lead).not.toContain('empty · press to open the conversation');
    expect(lead).not.toContain('const subtitle = $derived');
    expect(lead).toContain("const stateHint = $derived(empty ? ' (empty)' : line.text ? ` (${line.text})` : '');");
    expect(lead).toContain('aria-label={`Open the ${label} of ${group?.key ?? scope.label}${stateHint}${unread ? \' (new answer)\' : \'\'}`}');
    expect(lead).toContain("const cardTitle = $derived([empty ? emptyHint : '', line.text, session ? `Last active ${fmtTime(session.state === 'running' ? session.updatedAt : session.lastTurnEndedAt ?? session.updatedAt)}` : '', about, master && cost ? `This Change Master spent ${cost}` : ''].filter(Boolean).join('\\n'));");
  });
});
