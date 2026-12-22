import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The Change graph at any window size or zoom: its drawing viewport scrolls both ways and is capped to the side panel's
 * visible body (so the horizontal scrollbar is never out of reach below a tall drawing), the panel scrolls the rest of
 * its column, and the stacked narrow side panel keeps a usable height instead of collapsing to a header and a sliver.
 */
describe('change graph scrolling at any zoom', () => {
  const graph = readFileSync(new URL('./ChangeGraph.svelte', import.meta.url), 'utf8');
  const column = readFileSync(new URL('./ChangeGraphColumn.svelte', import.meta.url), 'utf8');
  const dock = readFileSync(new URL('../ui/SideDock.svelte', import.meta.url), 'utf8');
  const pane = readFileSync(new URL('../ui/TabDockPanel.svelte', import.meta.url), 'utf8');
  const scope = readFileSync(new URL('../components/ScopePage.svelte', import.meta.url), 'utf8');
  const rule = (text: string, selector: string) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return text.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
  };

  it('lets the drawing scroll both axes instead of clipping vertically', () => {
    const scroll = rule(graph, '.cg-scroll');
    expect(scroll).toContain('overflow: auto');
    expect(scroll).not.toContain('overflow-y: hidden');
    expect(scroll).toContain('min-width: 0');
    // Its viewport height is capped to the visible side-panel body, measured on the pane it lives in.
    expect(graph).toContain("closest<HTMLElement>('.tp-pane')");
    expect(graph).toContain('new ResizeObserver(measure)');
    expect(graph).toContain('style:max-height={viewportHeight');
    // The column and its graph wrapper can shrink; the panel body is the vertical scroller.
    expect(rule(column, '.cg-col')).toContain('minmax(0, 1fr)');
    expect(rule(column, '.cg-graph')).toContain('min-width: 0');
    expect(rule(pane, '.tp-pane')).toContain('overflow: auto');
    expect(rule(pane, '.tp-pane')).toContain('min-height: 0');
  });

  it('keeps a usable stacked side panel and lets the narrow workspace row scroll', () => {
    const narrow = dock.slice(dock.indexOf('@media (max-width: 700px)'));
    const open = narrow.match(/\.sd\.sd-open\s*\{([^}]*height: 50%[^}]*)\}/)?.[1] ?? '';
    expect(open).toContain('min-height: 180px');
    expect(open).toContain('max-height: 100%');
    const row = rule(scope, '.hz-sessions-row');
    // The media block's `.hz-sessions-row` has the column direction and its own vertical scroll.
    const narrowScope = scope.slice(scope.lastIndexOf('@media (max-width: 700px)'));
    expect(rule(narrowScope, '.hz-sessions-row')).toContain('flex-direction: column');
    expect(rule(narrowScope, '.hz-sessions-row')).toContain('overflow-y: auto');
    expect(rule(narrowScope, '.hz-sessions-row > .hz-chat-pane')).toContain('min-height: clamp(200px, 36vh, 250px)');
    expect(row).toContain('display: flex');
  });
});
