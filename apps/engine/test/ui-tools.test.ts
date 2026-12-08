import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY } from '../src/config.js';
import { classify } from '../src/pi/permissions.js';
import { formatSnapshot } from '../src/ui/snapshot.js';
import { normalizeUrlUrl } from '../src/ui/target.js';
import type { RawSnapshot } from '../src/ui/types.js';

const snapshot = (nodes: RawSnapshot['nodes'], extra: Partial<RawSnapshot> = {}): RawSnapshot => ({
  url: 'http://localhost:5173/invoices',
  title: 'Invoices',
  width: 1280,
  height: 800,
  nodes,
  skipped: 0,
  truncated: false,
  ...extra,
});

describe('page snapshots', () => {
  it('renders controls with refs, values and state', () => {
    const text = formatSnapshot(snapshot([
      { ref: null, role: 'heading', name: 'Invoices', level: 1 },
      { ref: null, role: 'paragraph', name: '3 invoices, $12,400 outstanding' },
      { ref: 'e2', role: 'button', name: 'New invoice' },
      { ref: 'e3', role: 'link', name: 'Settings', href: '/settings' },
      { ref: 'e4', role: 'textbox', name: 'Search', value: 'acme' },
      { ref: 'e5', role: 'checkbox', name: 'Paid only', checked: true },
      { ref: 'e6', role: 'combobox', name: 'Status', value: 'Open', disabled: true },
      { ref: 'e7', role: 'button', name: 'Save', expanded: true },
    ]));

    expect(text).toContain('Page "Invoices" — http://localhost:5173/invoices · 1280×800');
    expect(text).toContain('Controls (6):');
    expect(text).toContain('[e2] button "New invoice"');
    expect(text).toContain('[e3] link "Settings" → /settings');
    expect(text).toContain('[e4] textbox "Search" value="acme"');
    expect(text).toContain('[e5] checkbox "Paid only" checked');
    expect(text).toContain('[e6] combobox "Status" value="Open" disabled');
    expect(text).toContain('[e7] button "Save" expanded');
    expect(text).toContain('h1 "Invoices"');
    expect(text).toContain('p "3 invoices, $12,400 outstanding"');
  });

  it('says so when the page is blank, and when the walk was cut', () => {
    expect(formatSnapshot(snapshot([]))).toContain('no visible text or controls');
    const cut = formatSnapshot(snapshot([{ ref: 'e1', role: 'button', name: 'One' }], { truncated: true, skipped: 2 }));
    expect(cut).toContain('truncated');
    expect(cut).toContain('2 iframe');
  });

  it('cuts long snapshots at maxChars', () => {
    const nodes = Array.from({ length: 100 }, (_, index) => ({ ref: `e${index}`, role: 'button', name: `Button number ${index}` }));
    const text = formatSnapshot(snapshot(nodes), { maxChars: 800 });
    expect(text.length).toBeLessThan(1000);
    expect(text).toContain('snapshot cut at 800 characters');
  });
});

describe('app URL resolution', () => {
  it('accepts absolute http(s) URLs and bare localhost', () => {
    expect(normalizeUrlUrl('http://localhost:3000')).toBe('http://localhost:3000/');
    expect(normalizeUrlUrl('https://example.test/app')).toBe('https://example.test/app');
    expect(normalizeUrlUrl('localhost:5173')).toBe('http://localhost:5173/');
    expect(normalizeUrlUrl('127.0.0.1:8080')).toBe('http://127.0.0.1:8080/');
  });

  it('resolves paths against a base and rejects what it cannot open', () => {
    expect(normalizeUrlUrl('/invoices', 'http://localhost:3000')).toBe('http://localhost:3000/invoices');
    expect(normalizeUrlUrl('/invoices')).toBeNull();
    expect(normalizeUrlUrl('file:///etc/passwd')).toBeNull();
    expect(normalizeUrlUrl('javascript:alert(1)')).toBeNull();
  });
});

describe('UI tools are allowed without an approval card', () => {
  it('allows every ui_* tool in safe and ask modes', () => {
    const names = ['ui_open', 'ui_snapshot', 'ui_act', 'ui_assert', 'ui_screenshot', 'ui_logs', 'ui_eval', 'ui_close'];
    for (const name of names) {
      expect(classify(name, {}, DEFAULT_POLICY, new Set())).toBe('allow');
      expect(classify(name, { url: 'http://localhost:3000' }, { ...DEFAULT_POLICY, mode: 'ask' }, new Set())).toBe('allow');
    }
  });

  it('still asks for shell commands, and gates paths', () => {
    expect(classify('bash', { command: 'npm test' }, DEFAULT_POLICY, new Set())).toBe('ask');
    expect(classify('write', { path: 'C:/Users/me/.ssh/id_rsa' }, { ...DEFAULT_POLICY, mode: 'ask' }, new Set())).toBe('ask');
  });
});
