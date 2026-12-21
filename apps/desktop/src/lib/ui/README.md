# UI kit (`lib/ui`)

The one set of controls the app is built from. **Use these instead of hand-rolling markup** — near-duplicate buttons,
toggles and cards are how the UI drifted (different arrows, different click behaviour for the same job).
Import from the kit: `import { Button, IconButton } from '../ui';` (or the file directly).

| Primitive | Use it for | Never hand-roll |
|---|---|---|
| `Button` | a text button, optional leading icon | `<button class="ws-btn-small/tiny/new">` |
| `IconButton` | an icon-only action; `label` is required and becomes tooltip + aria-label (`bare` for a boxless action that belongs to the row beside it) | `<button class="ws-btn-icon">`, `.icon-btn` |
| `CollapseToggle` | collapsing / expanding any side panel, plus the strip that is left when collapsed | arrows, `«` `»`, chevrons for panels |
| `SideDock` / `TabDockPanel` | the column beside the chat and the one panel in it, switching between views as tabs | a side `<aside>` with its own width, handle, tab row or strip |
| `Card` | a bordered surface (`group`) or an empty state (`empty`) | `<div class="ws-group">`, `.hl-empty-card` |
| `Menu` / `MenuItem` | popup menus and their rows (`danger` for destructive rows) | `ws-menu`, `ws-menu-item` |
| `Popover` | a small floating panel opened from a trigger (footer details, a link-target picker, hidden tabs) | a hand-placed absolute panel with its own outside-click code |
| `Tab` | every tab: `variant` `page` \| `sub` \| `top` \| `panel`, `selected` | `ws-tab`, `subtab`, `hl-tab`, `os-tab` |
| `Chip` | status labels: `variant` `chip` \| `count` \| `tag`, `tone` `ok` \| `warn` \| `err` \| `info` \| `accent`, `quiet` (no box, plain muted text for header information) | `hl-chip`, `ws-count`, `ws-tag` spans |
| `Input` / `Textarea` | single- and multi-line text fields (`bind:value`, `bind:el` for the element) | raw `<input>` / `<textarea>` (checkbox, radio, file, range stay native) |
| `Field` | a caption above any control, plus optional hint | `<label class="hl-field">` |
| `LineList` / `LineRow` | a block of one-line items under a reply: a label, then per item a mark, a bold title, a muted hint and a faint tag (Next steps, Related sessions) | a chip row or a card per item, a hand-made list with its own rule and label |
| `Select` | any dropdown; gets a filter input once it is long (wraps `components/SearchSelect.svelte`) | native `<select>` |

## Button
Props: `variant` (`default` \| `primary` \| `ghost` \| `danger` \| `send` \| `save`), `size` (`sm` \| `md`, for default/danger), `icon`, `busy`, `disabled`, `pressed`, `quiet` (no outline at rest, for chrome), `title`, `type`, `onclick`; any other attribute (aria-*, data-*, style) is passed to the `<button>`.
```svelte
<Button variant="primary" icon="plus" onclick={add}>Add</Button>
```

## IconButton
Props: `icon`, **`label`** (required), `size` (`sm` 26px \| `md` 30px), `href`/`download` (renders a link), `disabled`, `busy` (spinner), `active`, `pressed`, `expanded`, `bare` (no box at rest, for an action revealed with its row), `quiet` (outline only on hover/focus, any size), `onclick`.
Utility actions (open in Explorer / VS Code / GitHub, copy, refresh, close, delete) are icon-only with the tooltip saying what they do. Use the shared icons `open-explorer`, `open-vscode`, `github` (a repository or pull request on GitHub) and `external-link` (any other page on the web).
```svelte
<IconButton icon="open-vscode" label="Open the folder in VS Code" busy={opening === 'vscode'} onclick={openVscode} />
```

## CollapseToggle
Props: `side` (`left` \| `right`: the edge the panel hugs), `collapsed`, `label` (lower-case panel name: builds "Collapse the …" / "Expand the …"), `variant` (`button` in the open panel's header \| `title` the panel's name in that header, a button too \| `strip` the collapsed panel as a vertical tab \| `row` the collapsed panel as a horizontal row), `quiet` (no outline at rest on the `button` variant, for side-panel chrome), `title` (visible text), `onToggle(next)`; strip, row and title take children for a count or dot.
The arrow **and the title** collapse the panel, and a collapsed strip or row is clickable along its whole length: never make only a small icon the target.
```svelte
{#if collapsed}
  <CollapseToggle variant="strip" side="left" collapsed label="repos panel" title="Workspaces" onToggle={(next) => (collapsed = next)} />
{:else}
  <CollapseToggle side="left" collapsed={false} label="repos panel" onToggle={(next) => (collapsed = next)} />
{/if}
```
## SideDock, TabDockPanel
`SideDock` is the one column to the right of the chat, with a shared, resizable width; collapsed it shrinks to a thin strip column. It holds `TabDockPanel`s (`components/RightPanel.svelte` is the one in use: OpenSpec Overview and Session artifacts, one body at a time).

`TabDockPanel` props: `id`, `tabs` (`{ id, title, icon?, badge?, actions? }[]`, in order of appearance), `active` (the tab id showing), `onPick(id)`, `open`, `onToggle(open)`, optional `label` (collapse tooltips) and `ariaLabel`, snippets `edge` (what the one collapsed strip shows beside its name: a count, a dot) and `body(id)` (each tab's content). With several tabs the header is a real tab row (`role="tablist"`, each `Tab variant="panel"` a `role="tab"`, arrow keys move between them) carrying the active tab's actions; with a single tab it is a plain panel header (name as the collapse title, `badge`, actions, arrow) with no tab row. Collapsed it is one full-length strip named after the active tab. Every tab's body stays mounted and the inactive ones are `hidden`, so switching tabs refetches nothing and loses no scroll or reader state.
```svelte
<SideDock>
  <TabDockPanel id="notes" {tabs} active={shown} onPick={(id) => (shown = id)} {open} onToggle={(next) => (open = next)} edge={edge} body={body} />
</SideDock>
{#snippet body(id: string)}…{/snippet}
```
The panel's open state and its picked tab are remembered per workspace by `lib/rightPanel.ts`, not by the kit.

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

## SideDock groups
Panels that open and close together share a dock. `SideDock group="…"` names that set (default: the workspace's), so a
second page with its own dock does not open or fold the first one; `sizeKey` remembers its width and `defaultWidth` starts it.

## Card
Props: `variant` (`group` \| `empty`), `icon` + `title` (header), `as` (`div` \| `section` \| `form`), `title`, `actions` (snippet), children; other attributes (aria-label, style, onsubmit) go to the element.

## Adding a primitive
Add it when the same control exists three or more times. Put it in `lib/ui/`, export it from `index.ts`, document it here, reuse
`Icon` and the existing theme classes (so it looks identical to what it replaces), and migrate the existing copies in the same change.
`uiKit.test.ts` fails on any raw `<select>`, `ws-btn-*` button, icon button, card or panel toggle outside `lib/ui`,
and on a side panel that grows its own `<aside>`, dock or `ResizeHandle` instead of living in the `SideDock`.

## Tokens
The kit's components, and every other style, take their values from `lib/theme/tokens.css`. Nothing else defines them.
Write a colour as a token, `color: var(--muted)`. For a token at some opacity, write
`color-mix(in srgb, var(--primary) 16%, transparent)`, not `rgba(217, 164, 65, 0.16)`.

| Group | Tokens | Use for |
|---|---|---|
| Surfaces, dark to light | `--surface-deep` · `--surface-sunken` · `--surface-input` · `--bg` · `--surface-panel` · `--surface-field` · `--surface-raised` · `--surface` · `--surface-lift` · `--surface-hover` · `--surface-chosen` | figures · code and terminals · prompt and filters · the page · pickers and side panels · secondary fields · menus, popovers and cards · panels · the user's bubble · hover · a selected card or row |
| Selection | `--surface-selected` (amber wash), `--surface-highlight` (amber-tinted solid) | a chosen row or option; the current row or a drop target |
| Lines | `--border`, `--border-strong` | outlines; fields and emphasised outlines |
| Text | `--text`, `--muted`, `--faint`, `--text-bright`, `--text-warm`, `--text-unread`, `--text-code` | body text; secondary text; hints; active tabs; amber chips; unread names; logs and preformatted output |
| Brand | `--primary`, `--primary-2`, `--accent`, `--primary-text` (on an amber wash), `--on-primary` (on a solid amber fill) | selection, focus and the main action |
| Status | `--ok`, `--warn`, `--error`, `--info`, `--error-text`, `--error-bright` | outcomes; a wash of a status colour takes its `-text` colour on top |
| Run state and diffs | `--running`, `--live`, `--env-up`, `--diff-add`, `--diff-add-text`, `--diff-del` | running sessions, live reviews, a started environment, added and removed lines |
| Kinds | `--stage-env`, `--stage-pr`, `--subagent`, `--subagent-text`, `--quote-text`, `--lead-workspace-master(-text)`, `--lead-master(-text)` | things that keep their own hue everywhere they appear |
| Washes | `--neutral`, `--black`, `--white` | only at an opacity (`--neutral` for hover and tab washes, `--black` for shadows and scrims), or white behind images |
| Sizes | `--ctl-sm` 24px, `--ctl-md` 30px, `--chat-prompt-size`, `--chat-agent-size` | control heights; conversation text |

`lib/theme/tokens.test.ts` counts the literal colours, px font sizes and numeric z-index values in every style file
outside `tokens.css`, and fails when a file goes past its count in `tokens.baseline.json`. A new colour needs a new
token (named for its purpose, not its hue) or an existing one. After you remove literals, lower the baseline with
`$env:UPDATE_TOKEN_BASELINE='1'; npx vitest run --config vitest.config.ts src/lib/theme/tokens.test.ts` (from
`apps/desktop`). That command can only lower counts. Type and layer tokens are planned next. Until they exist, those
counts only stop growing.

## LineList, LineRow
`LineList` props: `label` (the small caps line above), `ariaLabel`, `compact` (no label and no rule, for a list under a tool call), `class`, children = the rows, snippet `foot` (what the block needs under its rows, e.g. a run bar). `LineRow` props: `title`, `hint` (gives way to an ellipsis before the title does), `tag` (faint, at the end), `tone` (`running` | `needs` | `error`, colours the hint), `pressed` (set it and the row is a toggle: a picked row gets the amber frame and opens to its whole hint; leave it unset for a row that just opens something), `disabled`, `tip` (hover text, the app's tooltip), `onclick`, snippets `lead` (the mark) and `extra` (drawn under a picked row).
```svelte
<LineList label="Related sessions">
  <LineRow title={name} hint="Working · 3/5 todos" tone="running" tag="launched" onclick={open}>
    {#snippet lead()}<StateMark state={mark} />{/snippet}
  </LineRow>
</LineList>
```

## Select
Props: `options` (`{ value, label, hint?, keywords?, disabled? }[]`), `value`, `onchange(value)`, `placeholder`, `searchThreshold`, `disabled`, `ariaLabel`.
```svelte
<Select options={levels.map((l) => ({ value: l, label: l }))} value={effort} onchange={(next) => (effort = next)} ariaLabel="Effort" />
```
