import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The chat column (header, messages, and the queue / live strip / composer above the prompt) stays inside the chat
 * pane however narrow the side panel leaves it. `.hz-chat-pane` clips horizontally, so a grid track that could be
 * sized by an item's min-content (the queue head's nowrap hint, a strip's nowrap tool line) made the whole composer
 * wider than the pane and cut the meta, Stop/Queue and pickers off at the side panel's edge.
 */
describe('composer fits the chat pane', () => {
  const chat = readFileSync(new URL('./components/ChatView.svelte', import.meta.url), 'utf8');
  const strip = readFileSync(new URL('./components/LiveStrip.svelte', import.meta.url), 'utf8');
  const workspace = readFileSync(new URL('./theme/workspace.css', import.meta.url), 'utf8');
  const rule = (text: string, selector: string) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return text.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
  };

  it('gives the wrap, composer, queue and live strip one shrinkable grid column', () => {
    // The wrap and the grids inside it: an implicit `auto` column takes a child's min-content as its width.
    expect(rule(chat, '.hl-composer-wrap')).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(rule(chat, '.hl-composer-wrap > :global(*)')).toContain('min-width: 0');
    expect(rule(workspace, '.ws-composer')).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(rule(workspace, '.ws-composer')).toContain('min-width: 0');
    expect(rule(strip, '.hl-strip')).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(rule(strip, '.hl-strip')).toContain('min-width: 0');
    expect(rule(chat, '.hl-queue')).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(rule(chat, '.hl-queue')).toContain('min-width: 0');
    expect(rule(chat, '.hl-queue-list')).toContain('grid-template-columns: minmax(0, 1fr)');
  });

  it('lets the queue head (whose hint never wraps) shrink and ellipsize instead of sizing the row', () => {
    const hint = rule(chat, '.hl-queue-hint');
    expect(hint).toContain('white-space: nowrap');
    expect(hint).toContain('min-width: 0');
    expect(hint).toContain('text-overflow: ellipsis');
    expect(rule(chat, '.hl-queue-head')).toContain('min-width: 0');
    expect(rule(chat, '.hl-queue-item')).toContain('min-width: 0');
  });
});
