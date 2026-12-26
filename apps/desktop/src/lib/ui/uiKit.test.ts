import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Guard for the UI kit (see ./README.md). Hand-rolled buttons, icon buttons, selects, cards and panel toggles
 * drift apart (different looks, different click behaviour), so the raw forms are refused outside lib/ui:
 * use Button / IconButton / Select / Card / CollapseToggle. Do NOT add a file to ALLOWED to make this pass;
 * extend the kit instead (see "Adding a primitive" in the README).
 */
const RULES: { name: string; use: string; re: RegExp }[] = [
  { name: 'native <select>', use: 'Select', re: /<select\b/g },
  { name: 'raw icon button (ws-btn-icon / .icon-btn)', use: 'IconButton', re: /ws-btn-icon|class="icon-btn/g },
  { name: 'raw text button (ws-btn-*)', use: 'Button', re: /<(?:button|a)\b[^>]*class="[^"]*\bws-btn-(?:small|tiny|new|ghost|danger|send|save|amber)\b/g },
  { name: 'raw card (ws-group / hl-empty-card)', use: 'Card', re: /<(?:div|section|form|article)\b[^>]*class="(?:ws-group|hl-empty-card)[ "]/g },
  { name: 'raw tab (ws-tab / subtab / hl-tab / os-tab)', use: 'Tab', re: /<button\b[^>]*class="(?:ws-tab|subtab|hl-tab|os-tab)[ "]/g },
  { name: 'raw menu (ws-menu / ws-menu-item)', use: 'Menu / MenuItem', re: /class="ws-menu(?:-item)?[ "]/g },
  { name: 'raw chip / count / tag', use: 'Chip', re: /<span\b[^>]*class="(?:hl-chip|ws-count|ws-tag)[ "]/g },
  { name: 'raw text input (use Input; checkbox/radio/file/range stay native)', use: 'Input', re: /<input\b(?![^>]*type="(?:checkbox|radio|file|range|hidden)")/g },
  { name: 'raw <textarea>', use: 'Textarea', re: /<textarea\b/g },
  { name: 'raw field label (hl-field / os-field)', use: 'Field', re: /<label\b[^>]*class="(?:hl-field|os-field)[ "]/g },
  { name: "the browser's own question (confirm / alert / prompt)", use: 'confirmAction', re: /\bwindow\.(?:confirm|alert|prompt)\(|(?<![\w.])(?:confirm|alert|prompt)\(\s*[`'"]/g },
  { name: 'hand-rolled dialog', use: 'Dialog or confirmAction', re: /\baria-modal=|class="[^"]*\bhl-(?:modal|overlay)[ "]/g },
  { name: 'checkbox as an on/off setting (accept only in a list where several are picked)', use: 'Switch', re: /role="switch"/g },
  { name: 'hand-rolled segmented choice', use: 'Segmented', re: /class="[^"]*\bws-seg\b/g },
  { name: 'a symbol typed as text where an icon belongs', use: 'Icon', re: /[💬▶✓✔✕✖✗↻↺▾▸☰🗑⚙☐☑⏳]/gu },
  { name: 'search box', use: 'SearchField', re: /<Input\b(?:[^>]|=>)*(?:type="search"|placeholder="(?:Search|Filter|Find)\b)/g },
  { name: 'typed "Loading…"', use: 'Loading', re: /<(?:p|div)\b[^>]*>\s*<Spinner[^>]*\/>\s*(?:Loading|Reading|Opening)\b/g },
  { name: 'hand-rolled panel collapse (hz-collapse / hz-strip-btn)', use: 'CollapseToggle', re: /hz-collapse|hz-strip-btn/g },
];

/** Known leftovers, with why. Each entry may only go away, never grow . */
const ALLOWED: Record<string, string[]> = {
  // Full-window viewers of one picture or diagram, with no title row; FileFind only looks for the dialog that is open.
  'components/DiagramViewer.svelte': ['hand-rolled dialog'],
  'components/ImagePreview.svelte': ['hand-rolled dialog'],
  'components/FileFind.svelte': ['hand-rolled dialog'],
  // Takes a pasted URL as well as a search, and lists its answers under itself.
  'components/RepoPicker.svelte': ['search box'],
  // The code editor is a low-level textarea overlay with its own styling and syntax colouring.
  'components/CodeEditor.svelte': ['raw <textarea>'],
  // Inline rename fields use a `use:focusOnMount` action, which a component cannot take.
  'components/ScopeRail.svelte': ['raw text input (use Input; checkbox/radio/file/range stay native)'],
};

const lib = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function svelteFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === 'ui' ? [] : svelteFiles(full);
    return full.endsWith('.svelte') ? [full] : [];
  });
}

describe('UI kit', () => {
  it('has no hand-rolled equivalents of kit primitives outside lib/ui', () => {
    const found: string[] = [];
    const files = [...svelteFiles(lib), path.resolve(lib, '..', 'App.svelte')];
    for (const file of files) {
      const rel = path.relative(lib, file).split(path.sep).join('/');
      // Comments may name what the rules refuse.
      const text = readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      for (const rule of RULES) {
        if (ALLOWED[rel]?.includes(rule.name)) continue;
        if (rule.re.test(text)) found.push(`${rel}: ${rule.name} -> use ${rule.use}`);
        rule.re.lastIndex = 0;
      }
    }
    expect(found, 'Use the kit in lib/ui instead (see lib/ui/README.md)').toEqual([]);
    // It reads every .svelte file: on a busy disk (a landing running several suites at once) that alone took over 10 s.
  }, 60_000);

  it('keeps the side panel in the SideDock as one tabbed panel, not a panel of its own per view', () => {
    const page = readFileSync(path.resolve(lib, 'components/ScopePage.svelte'), 'utf8');
    expect(page.match(/<RightPanel\b/g)).toHaveLength(1);
    expect(page).not.toMatch(/<SideDock\b|<TabDockPanel\b/);
    const panel = readFileSync(path.resolve(lib, 'components/RightPanel.svelte'), 'utf8');
    // One panel, with the views as tabs of it: nothing else may grow a dock in the chat.
    expect(panel.match(/<SideDock>/g)).toHaveLength(1);
    expect(panel).toContain('<TabDockPanel');
    expect(panel).not.toMatch(/<aside\b|<ResizeHandle\b/);
    for (const file of ['components/SessionArtifacts.svelte', 'openspec/ChangeProgressColumn.svelte']) {
      const text = readFileSync(path.resolve(lib, file), 'utf8');
      // The tab bodies carry no panel chrome of their own: no header, no collapse, no width.
      expect(text, file).not.toMatch(/<aside\b|<TabDockPanel\b|<SideDock\b|<ResizeHandle\b|<CollapseToggle\b/);
    }
  });

  it('gives the PR Reviews list a strip and a title toggle like the Workspaces rail', () => {
    for (const file of ['components/ReviewsPage.svelte', 'components/ScopeRail.svelte', 'components/WorkspacePage.svelte']) {
      const text = readFileSync(path.resolve(lib, file), 'utf8');
      expect(text, file).toMatch(/<CollapseToggle[^>]*variant="(?:title|strip)"/);
    }
    expect(readFileSync(path.resolve(lib, 'components/review/ReviewInbox.svelte'), 'utf8')).toContain('variant="title"');
    expect(readFileSync(path.resolve(lib, 'components/ReviewsPage.svelte'), 'utf8')).toContain('variant="strip"');
  });
});
