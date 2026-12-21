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
    expect(lead).toMatch(/\.os-lead-card\.ws-lead \{[\s\S]*?padding: 2px 6px;/);
    expect(lead).toMatch(/\.os-lead-card\.ws-lead\.master \{[\s\S]*?padding: 2px 6px 3px;/);
  });

  it('gives every workspace block a softly tinted background', () => {
    expect(rail).toMatch(/\.hz-scope-node \{ padding: 3px 4px 5px; background: color-mix\(in srgb, var\(--surface\) 45%, var\(--surface-panel\)\); \}/);
    expect(rail).not.toContain('.hz-scope-node + .hz-scope-node { padding-top: 3px; border-top: 1px solid var(--border); }');
    expect(rail).toMatch(/\.hz-none \{[^}]*background: color-mix\(in srgb, var\(--surface\) 45%, var\(--surface-panel\)\);/);
    expect(rail).toMatch(/\.hz-scope-list \{ container-type: inline-size; container-name: hz-scope; gap: 4px; padding: 2px 0; \}/);
  });

  it('lays the change sessions out as two-column tiles, keeping subject sessions two-up until the tile grid is too narrow', () => {
    expect(rail).toMatch(/\.hz-group-list\.hz-tiles \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
    expect(rail).toMatch(/\.hz-group-list\.hz-tiles \{[^}]*container-type: inline-size; container-name: hz-tiles;/);
    expect(rail).toContain('class:hz-tile={tile}');
    expect(rail).toContain('class:hz-tile-wide={tileWide}');
    expect(rail).toContain('class:hz-tile-subject={tileSubject}');
    expect(rail).toContain('{@const tileSubject = tile && !!session.openspec?.subject}');
    expect(rail).toContain('{@const tileWide = tile && !stage}');
    expect(rail).toContain('{#if tileSubject}<span class="hz-sess-subject hz-tile-sub">{shortSubjectOf(scopeId, session)}</span>{/if}');
    expect(rail).toContain('<span class="hz-tile-glyph" aria-hidden="true">');
    expect(rail).toMatch(/\.hz-group-list\.hz-tiles > \.hz-sess\.hz-tile-wide \{ grid-column: 1 \/ -1; \}/);
    expect(rail).toMatch(/@container hz-tiles \(max-width: 245px\) \{\n    \.hz-group-list\.hz-tiles > \.hz-sess\.hz-tile-subject \{ grid-column: 1 \/ -1; \}/);
    expect(rail).toMatch(/\.hz-sess\.hz-tile \{[^}]*border-left: 2px solid color-mix\(in srgb, var\(--stage, var\(--border-strong\)\)/);
  });

  it('keeps every session tile a full row: state mark, pick/tick, actions, rename and drag markup stay', () => {
    expect(rail).toContain('{#if tile && stageIcon}<span class="hz-tile-glyph" aria-hidden="true"><Icon name={stageIcon} size={11} stroke={2} /></span>{/if}');
    expect(rail).toContain('{@render stageTag(scopeId, session, !tile)}');
    expect(rail).toContain('{@render sessionMenu(session, archived ? \'archived\' : \'session\', archived || stage ? null : session.title || \'Untitled session\')}');
    expect(rail).toContain('<IconButton bare icon="pencil" size="sm" label="Rename this session"');
    expect(rail).toContain('class:hz-sess-renaming={tile && renamingSession === session.id && !archived && !stage}');
  });

  it('marks official OpenSpec stages without a chip box: bold full-ink name and a solid 3px tile edge', () => {
    expect(rail).toContain("import { isOpenSpecStage, stageChipClass, stageClass, stageIconName } from '../openspec/stageStyle';");
    expect(rail).toContain('class:hz-stage-official={!!stageName && isOpenSpecStage(stageName)}');
    expect(rail).toContain('class:hz-stage-official={stageOfficial}');
    expect(rail).toContain('{@const stageOfficial = !!stage && isOpenSpecStage(stage)}');
    expect(rail).not.toContain('.hz-sess-stage.stage-chip-filled { background:');
    expect(rail).toMatch(/\.hz-sess\.hz-tile\.hz-stage-official \{ border-left-width: 3px; border-left-color: var\(--stage/);
    expect(rail).toMatch(/\.hz-sess-stage\.hz-stage-official \{ color: var\(--stage, var\(--stage-custom\)\); font-weight: 700;/);
    expect(rail).toMatch(/\.hz-sess\.hz-tile\.hz-stage-official\.on \{ border-left-color: var\(--stage/);
    expect(rail).toMatch(/\.hz-sess\.hz-tile\.hz-stage-official\.unread:not\(\.on\) \{ border-left-color: var\(--stage/);
    expect(lead).toContain('class:hz-stage-official={isOpenSpecStage(stage)}');
    expect(lead).toMatch(/\.ws-launched-row \.ws-launched-stage \{[\s\S]*?border: 0; background: transparent;[\s\S]*?color: color-mix\(in srgb, var\(--stage, var\(--stage-custom\)\) 55%, var\(--muted\)\);/);
    expect(lead).toMatch(/\.ws-launched-row \.ws-launched-stage\.hz-stage-official \{ color: var\(--stage, var\(--stage-custom\)\); font-weight: 700;/);
  });

  it('shortens a subject\'s linked repo names with the OpenSpec helpers and caches the labels per change', () => {
    const repos = read('./railRepos.svelte.ts');
    expect(repos).toContain("import { fetchRepos, onOpenSpecChanged } from './openspec.svelte';");
    expect(repos).toContain('shortRepoNames(repos)');
    expect(repos).toContain('if (!this.#asked.has(key))');
    expect(rail).toContain('railRepos.names(scopeId, change)');
    expect(rail).toContain('return names ? shortSubject(subject, names) : subject;');
    expect(rail).toContain('return shortSessionTitle(session, shortNamesOf(scopeId, session));');
    expect(rail).toContain('{shortSubjectOf(scopeId, session)}');
    expect(lead).toContain('shortSessionTitle(item, item.openspec?.change ? railRepos.names(scope.id, item.openspec.change) : null)');
  });

  it('renders the Change Master as the banner and the Workspace Master as the same hero with a aligned launched block', () => {
    expect(lead).toContain('class="ws-card ws-lead os-lead-card"');
    expect(lead).toContain('class="os-lead-avatar" aria-hidden="true">◎</span>');
    expect(lead).toContain('{#if !master && block.length > 0}');
    expect(lead).toMatch(/\.ws-launched\.lead-workspace-master \{[\s\S]*?margin: 3px 0 2px 19px; padding: 4px 0 2px 8px;[\s\S]*?border-left: 2px solid color-mix\(in srgb, var\(--lead-workspace-master\) 75%, transparent\);/);
    expect(lead).toMatch(/\.os-lead-card\.ws-lead\.master \{[\s\S]*?border-bottom: 1px solid color-mix\(in srgb, var\(--lead\) 32%, var\(--border\)\);/);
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
