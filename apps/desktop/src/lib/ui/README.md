# UI kit (`lib/ui`)

The one set of controls the app is built from. **Use these instead of hand-rolling markup** — near-duplicate buttons,
toggles and cards are how the UI drifted (different arrows, different click behaviour for the same job).
Import from the kit: `import { Button, IconButton } from '../ui';` (or the file directly).

| Primitive | Use it for | Never hand-roll |
|---|---|---|
| `Button` | a text button, optional leading icon | `<button class="ws-btn-small/tiny/new">` |
| `IconButton` | an icon-only action; `label` is required and becomes tooltip + aria-label (`bare` for a boxless action that belongs to the row beside it) | `<button class="ws-btn-icon">`, `.icon-btn` |
| `CollapseToggle` | collapsing / expanding any side panel, plus the strip that is left when collapsed | arrows, `«` `»`, chevrons for panels |
| `SideDock` / `DockPanel` | the column of side panels beside the chat; each panel is a `DockPanel` | a side `<aside>` with its own width, handle and strip |
| `Card` | a bordered surface (`group`) or an empty state (`empty`) | `<div class="ws-group">`, `.hl-empty-card` |
| `Menu` / `MenuItem` | popup menus and their rows (`danger` for destructive rows) | `ws-menu`, `ws-menu-item` |
| `Popover` | a small floating panel opened from a trigger (footer details, a link-target picker, hidden tabs) | a hand-placed absolute panel with its own outside-click code |
| `Tab` | every tab: `variant` `page` \| `sub` \| `top` \| `panel`, `selected` | `ws-tab`, `subtab`, `hl-tab`, `os-tab` |
| `Chip` | status labels: `variant` `chip` \| `count` \| `tag`, `tone` `ok` \| `warn` \| `err` \| `info` \| `accent`, `quiet` (no box, plain muted text for header information) | `hl-chip`, `ws-count`, `ws-tag` spans |
| `Input` / `Textarea` | single- and multi-line text fields (`bind:value`, `bind:el` for the element) | raw `<input>` / `<textarea>` (checkbox, radio, file, range stay native) |
| `Field` | a caption above any control, plus optional hint | `<label class="hl-field">` |
| `Select` | any dropdown; gets a filter input once it is long (wraps `components/SearchSelect.svelte`) | native `<select>` |

## Button
Props: `variant` (`default` \| `primary` \| `ghost` \| `danger` \| `send` \| `save`), `size` (`sm` \| `md`, for default/danger), `icon`, `busy`, `disabled`, `pressed`, `quiet` (no outline at rest, for chrome), `title`, `type`, `onclick`; any other attribute (aria-*, data-*, style) is passed to the `<button>`.
```svelte
<Button variant="primary" icon="plus" onclick={add}>Add</Button>
```

## IconButton
Props: `icon`, **`label`** (required), `size` (`sm` 26px \| `md` 30px), `href`/`download` (renders a link), `disabled`, `busy` (spinner), `active`, `pressed`, `expanded`, `bare` (no box at rest, for an action revealed with its row), `quiet` (outline only on hover/focus, any size), `onclick`.
Utility actions (open in Explorer / VS Code / GitHub, copy, refresh, close, delete) are icon-only with the tooltip saying what they do. Use the shared icons `open-explorer`, `open-vscode`, `external-link`.
```svelte
<IconButton icon="open-vscode" label="Open the folder in VS Code" busy={opening === 'vscode'} onclick={openVscode} />
```

## CollapseToggle
Props: `side` (`left` \| `right`: the edge the panel hugs), `collapsed`, `label` (lower-case panel name: builds "Collapse the …" / "Expand the …"), `variant` (`button` in the open panel's header \| `title` the panel's name in that header, a button too \| `strip` the collapsed panel as a vertical tab \| `row` the collapsed panel as a horizontal row), `title` (visible text), `onToggle(next)`; strip, row and title take children for a count or dot.
The arrow **and the title** collapse the panel, and a collapsed strip or row is clickable along its whole length: never make only a small icon the target.
```svelte
{#if collapsed}
  <CollapseToggle variant="strip" side="left" collapsed label="repos panel" title="Workspaces" onToggle={(next) => (collapsed = next)} />
{:else}
  <CollapseToggle side="left" collapsed={false} label="repos panel" onToggle={(next) => (collapsed = next)} />
{/if}
```
## SideDock, DockPanel
`SideDock` is the one column to the right of the chat; it holds `DockPanel`s stacked vertically with one shared, resizable width. `DockPanel` props: `id`, `title`, `label`, `icon?`, `open`, `onToggle(open)`, snippets `extra` (next to the title), `actions` (right of the header), `edge` (what the collapsed form shows: a count, a dot), children = the body. Open panels share the column's height, collapsed ones are compact header rows; with every panel collapsed the column shrinks to thin full-height strips.
```svelte
<SideDock>
  <DockPanel id="notes" title="Notes" label="notes panel" {open} onToggle={(next) => (open = next)}>…</DockPanel>
</SideDock>
```

Inline expandable rows (a chevron beside a tree node or finding) are a different thing and keep their own chevron.

## Menu, Tab, Chip
`Menu` wraps `MenuItem`s (`danger`, `disabled`, `title`, `onclick`). `Tab` only styles the tab; pass `role="tab"` / `aria-selected` yourself on a real tab set. `Chip` takes `tone` as a string, so a computed tone works: `<Chip tone={status.cls}>`. `quiet` drops the box for information that is not a badge (a branch, a cost in a header row): plain muted mono text, keeping its title and click handler. `Button` also takes `href` and then renders a link that looks like the button.
```svelte
<Menu>
  <MenuItem onclick={rename}>Rename</MenuItem>
  <MenuItem danger onclick={remove}>Delete</MenuItem>
</Menu>
<Tab variant="sub" selected={view === 'a'} onclick={() => (view = 'a')}>A</Tab>
<Chip tone="warn">needs you</Chip>
```

## Popover
Props: `open` (bindable), `align` (`start` \| `end`), `maxHeight`, **`label`** (the panel's accessible name), `class`, snippet `trigger({ open, toggle })` that draws the button, children = the panel. It floats above the page (nothing clips it) and closes on a click outside or Escape. `Button` / `IconButton` also have a borderless look: `variant="ghost"` and `bare`.
```svelte
<Popover label="Session details" align="end">
  {#snippet trigger({ open, toggle })}<IconButton icon="info" label="Details" expanded={open} onclick={toggle} />{/snippet}
  <p>…</p>
</Popover>
```

## Input, Textarea, Field
`Input` takes `type` (`text` \| `search` \| `password` \| `number` \| `url`), `class`, and passes everything else (placeholder, oninput, onkeydown, min/max…) to the element; typed like a native input. `Textarea` is the same for `<textarea>`, plus `autosize` (with `minRows` 3, `maxRows` 20): the height follows the text, capped at `maxRows` or 40% of the window, then it scrolls. `Field` takes `label` (or a `caption` snippet for rich text), `hint`, `variant` (`default` \| `os`).
```svelte
<Field label="Folder path">
  <Input bind:value={path} placeholder="Full path" />
</Field>
```
Known exceptions (see the guard test): the code editor's textarea and the rename inputs that need `use:focusOnMount`.

## Card
Props: `variant` (`group` \| `empty`), `icon` + `title` (header), `as` (`div` \| `section` \| `form`), `title`, `actions` (snippet), children; other attributes (aria-label, style, onsubmit) go to the element.

## Adding a primitive
Add it when the same control exists three or more times. Put it in `lib/ui/`, export it from `index.ts`, document it here, reuse
`Icon` and the existing theme classes (so it looks identical to what it replaces), and migrate the existing copies in the same change.
`uiKit.test.ts` fails on any raw `<select>`, `ws-btn-*` button, icon button, card or panel toggle outside `lib/ui`.

## Select
Props: `options` (`{ value, label, hint?, keywords?, disabled? }[]`), `value`, `onchange(value)`, `placeholder`, `searchThreshold`, `disabled`, `ariaLabel`.
```svelte
<Select options={levels.map((l) => ({ value: l, label: l }))} value={effort} onchange={(next) => (effort = next)} ariaLabel="Effort" />
```
