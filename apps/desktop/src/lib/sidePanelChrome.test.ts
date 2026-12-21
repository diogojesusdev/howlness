import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('the borderless right side panel chrome', () => {
  it('renders the panel maximize and collapse controls quiet', () => {
    expect(read('./components/RightPanel.svelte')).toMatch(/<IconButton quiet icon="maximize-2" label="Open the workspace's Artifacts tab/);
    const dock = read('./ui/TabDockPanel.svelte');
    expect(dock).toMatch(/<CollapseToggle quiet side="right" collapsed=\{false\}/);
    const collapse = read('./ui/CollapseToggle.svelte');
    expect(collapse).toContain('quiet?: boolean;');
    expect(collapse).toContain('class:ws-btn-quiet={quiet}');
    // The rail and the PR Reviews list keep their boxed header collapse button.
    expect(read('./components/ScopeRail.svelte')).not.toContain('<CollapseToggle quiet');
    expect(read('./components/ReviewsPage.svelte')).not.toContain('<CollapseToggle quiet');
  });

  it('makes every artifact reader action a quiet icon button', () => {
    const viewer = read('./components/ArtifactViewer.svelte');
    const start = viewer.indexOf('<div class="av-actions">');
    const end = viewer.indexOf('\n    </div>', start);
    expect(start).toBeGreaterThan(-1);
    const actions = viewer.slice(start, end);
    const buttons = actions.match(/<IconButton\b[\s\S]*?\/>/g) ?? [];
    expect(buttons.length).toBeGreaterThanOrEqual(8);
    for (const button of buttons) expect(button).toMatch(/<IconButton quiet\b/);
    // The source toggle keeps its pressed state visible through the kit's active style.
    expect(actions).toContain('pressed={source} active={source}');
  });

  it('keeps the OpenSpec Overview header icon buttons quiet', () => {
    const column = read('./openspec/ChangeGraphColumn.svelte');
    const buttons = column.match(/<IconButton\b[\s\S]*?\/>/g) ?? [];
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) expect(button).toMatch(/<IconButton\b[^>]*\bquiet\b/);
  });
});
