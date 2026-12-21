import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The runbook / env.json overlay (TextOverlay) has one scroller: the shown document. The modal frame is a bounded
 * flex column that never scrolls, its heads stay put, and the file's own editor or Markdown surface fills the body
 * and scrolls inside itself (the wheel over the head, padding or gutter is forwarded to that scroller).
 */
describe('runbook overlay scrolling', () => {
  const css = readFileSync(new URL('./openspec.css', import.meta.url), 'utf8');
  const tokens = readFileSync(new URL('../theme/tokens.css', import.meta.url), 'utf8');
  const overlay = readFileSync(new URL('./TextOverlay.svelte', import.meta.url), 'utf8');
  const rule = (selector: string) => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

  it('opens the viewer at the shared document height and fills the frame with its body', () => {
    expect(tokens).toMatch(/--modal-viewer-h:\s*min\(80vh,\s*calc\(100vh - 60px\)\)/);
    const modal = rule('.hl-modal.os-artifact-overlay');
    expect(modal).toContain('height: var(--modal-viewer-h)');
    expect(modal).toContain('max-height: none');
    const body = rule('.os-artifact-overlay > .hl-modal-body');
    expect(body).toContain('flex: 1 1 0');
    expect(body).toContain('min-height: 0');
  });

  it('keeps the artifact overlay a bounded flex column that never scrolls', () => {
    const modal = rule('.hl-modal.os-artifact-overlay');
    expect(modal).toContain('display: flex');
    expect(modal).toContain('flex-direction: column');
    expect(modal).toContain('overflow: hidden');
    expect(rule('.os-artifact-overlay > .hl-modal-head')).toContain('flex: none');
    const body = rule('.os-artifact-overlay > .hl-modal-body');
    expect(body).toContain('min-height: 0');
    expect(body).toContain('overflow: auto');
  });

  it('makes the single-document overlay scroll the file, never its body', () => {
    expect(overlay).toContain('os-artifact-overlay os-doc-overlay');
    expect(rule('.os-artifact-overlay.os-doc-overlay > .hl-modal-body')).toContain('overflow: hidden');
    const pane = rule('.os-doc-pane');
    expect(pane).toContain('flex: 1 1 0');
    expect(pane).toContain('min-height: 0');
    expect(pane).toContain('overflow: auto');
    expect(pane).toContain('overscroll-behavior: contain');
    // The file fills its pane: the code editor no longer height-calculates from the viewport, the Markdown surface scrolls.
    const code = rule('.os-doc-overlay .os-doc .os-code');
    expect(code).toContain('flex: 1 1 auto');
    expect(code).toContain('height: auto');
    expect(rule('.os-doc-overlay .os-doc .os-md-surface')).toContain('overflow: auto');
    expect(rule('.os-doc-overlay .os-doc-head')).toContain('position: static');
  });

  it('forwards the wheel outside the scroller to the shown document', () => {
    expect(overlay).toContain('onwheel={onWheel}');
    expect(overlay).toMatch(/const scroller = [\s\S]*?\.os-doc-pane \.ce-text, \.os-doc-pane \.os-md-surface/);
    expect(overlay).toContain('scroller.scrollTop += event.deltaY');
  });
});
