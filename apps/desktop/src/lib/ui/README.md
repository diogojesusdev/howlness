# UI kit (`lib/ui`)

The one set of controls the app is built from. **Use these instead of hand-rolling markup** — near-duplicate buttons,
toggles and cards are how the UI drifted (different arrows, different click behaviour for the same job).
Import from the kit: `import { Button, IconButton } from '../ui';` (or the file directly).

| Primitive | Use it for | Never hand-roll |
|---|---|---|
| `Button` | a text button, optional leading icon | `<button class="ws-btn-small/tiny/new">` |
| `IconButton` | an icon-only action; `label` is required and becomes tooltip + aria-label | `<button class="ws-btn-icon">`, `.icon-btn` |
| `CollapseToggle` | collapsing / expanding any side panel, plus the strip that is left when collapsed | arrows, `«` `»`, chevrons for panels |
| `Card` | a bordered surface (`group`) or an empty state (`empty`) | `<div class="ws-group">`, `.hl-empty-card` |
| `Menu` / `MenuItem` | popup menus and their rows (`danger` for destructive rows) | `ws-menu`, `ws-menu-item` |
| `Tab` | every tab: `variant` `page` \| `sub` \| `top` \| `panel`, `selected` | `ws-tab`, `subtab`, `hl-tab`, `os-tab` |
| `Chip` | status labels: `variant` `chip` \| `count` \| `tag`, `tone` `ok` \| `warn` \| `err` \| `info` \| `accent` | `hl-chip`, `ws-count`, `ws-tag` spans |
| `Input` / `Textarea` | single- and multi-line text fields (`bind:value`, `bind:el` for the element) | raw `<input>` / `<textarea>` (checkbox, radio, file, range stay native) |
| `Field` | a caption above any control, plus optional hint | `<label class="hl-field">` |
| `Select` | any dropdown; gets a filter input once it is long (wraps `components/SearchSelect.svelte`) | native `<select>` |

## Button
Props: `variant` (`default` \| `primary` \| `ghost` \| `danger` \| `send` \| `save`), `size` (`sm` \| `md`, for default/danger), `icon`, `busy`, `disabled`, `pressed`, `title`, `type`, `onclick`; any other attribute (aria-*, data-*, style) is passed to the `<button>`.
```svelte
<Button variant="primary" icon="plus" onclick={add}>Add</Button>
```

## IconButton
Props: `icon`, **`label`** (required), `size` (`sm` 26px \| `md` 30px), `href`/`download` (renders a link), `disabled`, `busy` (spinner), `active`, `pressed`, `expanded`, `onclick`.
Utility actions (open in Explorer / VS Code / GitHub, copy, refresh, close, delete) are icon-only with the tooltip saying what they do. Use the shared icons `open-explorer`, `open-vscode`, `external-link`.
```svelte
<IconButton icon="open-vscode" label="Open the folder in VS Code" busy={opening === 'vscode'} onclick={openVscode} />
```

## CollapseToggle
Props: `side` (`left` \| `right`: the edge the panel hugs), `collapsed`, `label` (lower-case panel name: builds "Collapse the …" / "Expand the …"), `variant` (`button` in the open panel's header \| `strip` for the collapsed tab), `title` (strip text), `onToggle(next)`; the strip takes children for a count or dot.
Only the toggle itself is clickable — the header around it is not.
```svelte
{#if collapsed}
  <CollapseToggle variant="strip" side="left" collapsed label="repos panel" title="Workspaces" onToggle={(next) => (collapsed = next)} />
{:else}
  <CollapseToggle side="left" collapsed={false} label="repos panel" onToggle={(next) => (collapsed = next)} />
{/if}
```
Inline expandable rows (a chevron beside a tree node or finding) are a different thing and keep their own chevron.

## Menu, Tab, Chip
`Menu` wraps `MenuItem`s (`danger`, `disabled`, `title`, `onclick`). `Tab` only styles the tab; pass `role="tab"` / `aria-selected` yourself on a real tab set. `Chip` takes `tone` as a string, so a computed tone works: `<Chip tone={status.cls}>`. `Button` also takes `href` and then renders a link that looks like the button.
```svelte
<Menu>
  <MenuItem onclick={rename}>Rename</MenuItem>
  <MenuItem danger onclick={remove}>Delete</MenuItem>
</Menu>
<Tab variant="sub" selected={view === 'a'} onclick={() => (view = 'a')}>A</Tab>
<Chip tone="warn">needs you</Chip>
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
