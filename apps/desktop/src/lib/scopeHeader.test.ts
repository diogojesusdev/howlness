import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('the borderless workspace header bar', () => {
  it('drops the border of the header tags and chips while keeping their colours', () => {
    const page = read('./components/ScopePage.svelte');
    expect(page).toContain('<OpenSpecTag info={scope.openspec} size={12} quiet />');
    expect(page).toMatch(/\.hz-head :global\(\.hl-chip\.err\),[\s\S]*?border-color: transparent;/);
    const tag = read('./components/OpenSpecTag.svelte');
    expect(tag).toContain('quiet = false');
    expect(tag).toContain('class:quiet');
    expect(tag).toMatch(/\.hz-os-badge\.quiet \{ border-color: transparent; \}/);
  });

  it('makes the header buttons quiet so they keep their colours without an outline at rest', () => {
    const page = read('./components/ScopePage.svelte');
    expect(page).toMatch(/<Button size="sm" action="refresh" quiet busy=\{retrying\}/);
    const run = read('./components/RunControl.svelte');
    expect(run).toMatch(/<Button size="sm" quiet class="hz-play"/);
    expect(run).toMatch(/<Button size="sm" quiet class=\{`hz-stop /);
    expect(run).toMatch(/<Button size="sm" quiet onclick=\{\(\) => onOpen\(run\.sessionId!\)\}>/);
    expect(run).not.toMatch(/<IconButton (?!quiet)[^>]*label="Runbook, services and logs"/);
    const css = read('./theme/workspace.css');
    expect(css).not.toMatch(/\.hz-play \{[^}]*border-color/);
    expect(css).not.toMatch(/\.hz-stop \{[^}]*border-color/);
    expect(css).toMatch(/\.hz-play:hover:not\(:disabled\), \.hz-play:focus-visible \{ color: var\(--ok\); \}/);
    expect(css).toMatch(/\.hz-run-state \{[^}]*border: 1px solid transparent/);
  });

  it('names the active change after the branch picker, as a label with no second picker or New change button', () => {
    const page = read('./components/ScopePage.svelte');
    expect(page.indexOf('<ActiveChange')).toBeGreaterThan(page.lastIndexOf('<BranchPicker'));
    expect(page).not.toContain('ChangePicker');
    expect(page).not.toContain('hz-new-change');
    const label = read('./components/ActiveChange.svelte');
    expect(label).not.toMatch(/<button|onclick/);
  });

  it('keeps the pickers borderless at rest with a hover fill and a focus box', () => {
    for (const [file, trigger] of [
      ['./components/BranchPicker.svelte', '.hz-branch-trigger'],
    ] as const) {
      const source = read(file);
      expect(source).toMatch(new RegExp(`\\${trigger} \\{[^}]*border-color: transparent;`));
      expect(source).toMatch(new RegExp(`\\${trigger}:hover, \\${trigger}\\.open \\{[^}]*border-color: transparent;[^}]*background: color-mix`));
      expect(source).toMatch(new RegExp(`\\${trigger}:focus-visible \\{[^}]*border-color: var\\(--border-strong\\);`));
    }
  });
});
