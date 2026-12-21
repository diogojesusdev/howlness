import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Source checks for the rail's Design C structure: the Change Master banner, change line, stage ribbon and tiles. */
const read = (relative: string): string => readFileSync(new URL(relative, import.meta.url), 'utf8');

describe('the Workspaces rail change card (Design C)', () => {
  const rail = read('../components/ScopeRail.svelte');
  const lead = read('../components/LeadCard.svelte');
  const grouper = read('./rail.svelte.ts');

  it('gives each change group its archived state and stage ribbon', () => {
    expect(grouper).toContain("import { ribbonSegments } from './stageRibbon';");
    expect(grouper).toContain('changeArchived: !!archivedChange,');
    expect(grouper).toContain('stages: summary ? ribbonSegments(summary, list) : archivedChange ? ribbonSegments(archivedChange, archived) : null,');
  });

  it('puts the Change Master banner, change line, ribbon and tiles in that order', () => {
    const banner = rail.indexOf('<div class="hz-group-banner">');
    const line = rail.indexOf('<div class="hz-group-head-row">');
    const ribbon = rail.indexOf('<div class="hz-ribbon" role="img"');
    const list = rail.indexOf('class:hz-tiles={isChange}');
    expect(banner).toBeGreaterThan(-1);
    expect(banner).toBeLessThan(line);
    expect(line).toBeLessThan(ribbon);
    expect(ribbon).toBeLessThan(list);
    expect(rail).toContain('<span class="hz-arch-pill">archived</span>');
    expect(rail).toContain('aria-label={`Stages: ${ribbonLabel(group.stages)}`}');
    expect(rail).toContain('{#each group.stages as segment (segment.name)}');
  });

  it('lays the change sessions out as two-column tiles, with subject sessions spanning both', () => {
    expect(rail).toMatch(/\.hz-group-list\.hz-tiles \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
    expect(rail).toContain('class:hz-tile={tile}');
    expect(rail).toContain('class:hz-tile-wide={tileWide}');
    expect(rail).toContain('{@const tileWide = tile && (!stage || !!session.openspec?.subject)}');
    expect(rail).toContain('<span class="hz-tile-glyph" aria-hidden="true">');
    expect(rail).toMatch(/\.hz-group-list\.hz-tiles > \.hz-sess\.hz-tile-wide \{ grid-column: 1 \/ -1; \}/);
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
    expect(lead).toContain('<span class="os-lead-open" aria-hidden="true">Open</span>');
    expect(lead).toContain("'empty · press to open the conversation'");
    expect(lead).toContain('{#if !master && block.length > 0}');
    expect(lead).toMatch(/\.ws-launched\.lead-workspace-master \{[\s\S]*?margin: 3px 0 2px 19px; padding: 4px 0 2px 8px;[\s\S]*?border-left: 2px solid color-mix\(in srgb, var\(--lead-workspace-master\) 75%, transparent\);/);
    expect(lead).toMatch(/\.os-lead-card\.ws-lead\.master \{[\s\S]*?border-bottom: 1px solid color-mix\(in srgb, var\(--lead\) 32%, var\(--border\)\);/);
  });
});
