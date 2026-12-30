# UI kit (`lib/ui`)

The one set of controls the app is built from. **Use these instead of hand-rolling markup** — near-duplicate buttons,
toggles and cards are how the UI drifted (different arrows, different click behaviour for the same job).
Import from the kit: `import { Button, IconButton } from '../ui';` (or the file directly).

**See them all, in every state:** start your worktree's dev server and open `http://127.0.0.1:<ui port>/kit.html`
(`src/kit/Gallery.svelte`). Start a new screen there, by finding the control that already does the job.

| Primitive | Use it for | Never hand-roll |
|---|---|---|
| `Button` | a text button, optional leading icon | `<button class="ws-btn-small/tiny/new">` |
| `action="…"` | what a `Button`, `IconButton` or `MenuItem` does, from `lib/actions.ts`: it brings the icon, and red for a destructive menu row | picking `trash`, `rotate-cw`, `undo`… by hand |
| `Dialog` | every window over the page: title left, one ✕, scrolling body, Cancel then the main action at the bottom right | `aria-modal`, `hl-modal`, an own backdrop or Escape handler |
| `confirmAction` / `confirmDiscard` | asking before something that cannot be undone | `window.confirm`, a button that changes into “Sure?” |
| `Switch` | on or off, taking effect at once | a checkbox, an On/Off button pair, a button named after a state |
| `Segmented` | one of two to four short options, all visible (`ws-seg` is its class) | a row of buttons that light up |
| `Choice` | the big answers of a dialog that asks “which of these?” | stacked buttons with an own layout |
| `SearchField` | every box that narrows a list: “Search <noun>”, a count, Escape clears | `Input` with a “Filter…” or “Find…” placeholder |
| `Loading` | waiting for something to be read: “Loading <what>…” | a `Spinner` with words of your own |
| `EmptyState` | a list with nothing in it (`line`), or a page with nothing yet (icon, title, a sentence, one action) | a grey paragraph |
| `MenuButton` | the ⋯ of a row, or a button with a caret that opens a `Menu` | an `IconButton` with its own open state and outside-click code |
| `IconButton` | an icon-only action; `label` is required and becomes tooltip + aria-label (`bare` for a boxless action that belongs to the row beside it) | `<button class="ws-btn-icon">`, `.icon-btn` |
| `CollapseToggle` | collapsing / expanding any side panel, plus the strip that is left when collapsed | arrows, `«` `»`, chevrons for panels |
| `SideDock` / `TabDockPanel` | the column beside the chat and the one panel in it, switching between views as tabs | a side `<aside>` with its own width, handle, tab row or strip |
| `Card` | a filled surface (`group`) or an empty state (`empty`) | `<div class="ws-group">`, `.hl-empty-card` |
| `Menu` / `MenuItem` | popup menus and their rows (`danger` for destructive rows) | `ws-menu`, `ws-menu-item` |
| `Popover` | a small floating panel opened from a trigger (footer details, a link-target picker, hidden tabs) | a hand-placed absolute panel with its own outside-click code |
| `Tab` | every tab: `variant` `page` \| `sub` \| `top` \| `panel`, `selected` | `ws-tab`, `subtab`, `hl-tab`, `os-tab` |
| `Chip` | status labels: `variant` `chip` \| `count` \| `tag`, `tone` `ok` \| `warn` \| `err` \| `info` \| `accent`, `quiet` (no box, plain muted text for header information) | `hl-chip`, `ws-count`, `ws-tag` spans |
| `Input` / `Textarea` | single- and multi-line text fields (`bind:value`, `bind:el` for the element) | raw `<input>` / `<textarea>` (checkbox, radio, file, range stay native) |
| `Field` | a caption above any control, plus optional hint | `<label class="hl-field">` |
| `LineList` / `LineRow` | a block of one-line items under a reply: a label, then per item a mark, a bold title, a muted hint and a faint tag (Next steps, Related sessions) | a chip row or a card per item, a hand-made list with its own rule and label |
| `Select` | any dropdown; gets a filter input once it is long (wraps `components/SearchSelect.svelte`) | native `<select>` |

## Button
Props: `variant` (`default` \| `primary` \| `danger`), `size` (`sm` \| `md`), `action` (or `icon`), `busy`, `disabled`, `pressed`, `quiet` (no outline at rest, for chrome), `title`, `type`, `onclick`; any other attribute (aria-*, data-*, style) is passed to the `<button>`.
```svelte
<Button variant="primary" icon="plus" onclick={add}>Add</Button>
<Button quiet variant="danger" action="delete" onclick={ask}>Delete all</Button>
```
Three strengths: `primary` (filled) is the one thing this card, dialog or page head is for, at most one in view; soft-filled is every
other action; `quiet` is for headers and rows. `danger` is filled only inside the question that confirms it; the button that leads
there is `danger` + `quiet`.

## Actions
`lib/actions.ts` holds each action once: its icon, the words that name it, and whether it destroys something. Say `action="delete"`,
`action="refresh"`, `action="undo"`, `action="open-github"`. `lib/actions.test.ts` reads every button and fails when the words name one
action and the icon shows another. A new kind of action gets a row there first.

## Dialog, confirmAction
`Dialog` props: `title`, `icon`, `subtitle`, `width`, `viewer` (fixed 80% frame for a document), `locked` (work under way), `onclose`,
`onsubmit` (body and footer become one form), snippets `head`, `bar`, `footer`. It owns the backdrop, Escape and the focus.
```svelte
if (!(await confirmAction({ title: `Delete “${name}”?`, body: 'Its conversation is removed for good.', action: 'Delete session', tone: 'danger' }))) return;
```
Name the thing, say what is lost and what stays, repeat the verb on the button. What can be undone does not ask: do it, and offer
`store.toast('info', 'Session archived.', { label: 'Undo', run })`.

## Switch, Segmented, SearchField, Loading, EmptyState
```svelte
<Switch checked={skill.on} label={skill.name} onchange={(next) => save(next)} />
<Segmented label="Text size" value={size} onchange={pick} options={[{ value: 'normal', label: 'Normal' }, { value: 'large', label: 'Large' }]} />
<SearchField bind:value={query} noun="skills" shown={shown.length} total={all.length} />
<Loading what="the changes" />
<EmptyState line>No skill matches “{query}”.</EmptyState>
```
A `Switch` sits at the right end of its row. Checkboxes stay for picking several items to act on together. More than four options, or
long ones, are a `Select`.

## IconButton
Props: `icon`, **`label`** (required), `size` (`sm` 26px \| `md` 30px), `href`/`download` (renders a link), `disabled`, `busy` (spinner), `active`, `pressed`, `expanded`, `bare` (no box at rest, for an action revealed with its row; with `active` its glyph takes the accent colour, e.g. a pin that is on), `quiet` (outline only on hover/focus, any size), `onclick`.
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
`SideDock` is the one column to the right of the chat, with a shared, resizable width; collapsed it shrinks to a thin strip column. It holds `TabDockPanel`s (`components/RightPanel.svelte` is the one in use: OpenSpec Overview, Session artifacts and more, one body at a time).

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
`Menu` wraps `MenuItem`s (`danger`, `disabled`, `title`, `onclick`). `Tab` only styles the tab; pass `role="tab"` / `aria-selected` yourself on a real tab set. `Chip` takes `tone` as a string, so a computed tone works: `<Chip tone={status.cls}>`. `quiet` drops the box for information that is not a badge (a branch, a cost in a header row): plain muted text, keeping its title and click handler. `Button` also takes `href` and then renders a link that looks like the button.
```svelte
<Menu>
  <MenuItem onclick={rename}>Rename</MenuItem>
  <MenuItem danger onclick={remove}>Delete</MenuItem>
</Menu>
<Tab variant="sub" selected={view === 'a'} onclick={() => (view = 'a')}>A</Tab>
<Chip tone="warn">needs you</Chip>
```

## Popover
Props: `open` (bindable), `align` (`start` \| `end`), `prefer` (`down` \| `up`: open on that side whenever it fits), `maxHeight`, **`label`** (the panel's accessible name), `class`, snippet `trigger({ open, toggle })` that draws the button, children = the panel. It floats above the page (nothing clips it) and closes on a click outside or Escape. `Button` and `IconButton` also have a borderless look: `quiet`, and `bare` for an icon that belongs to its row.
```svelte
<Popover label="Session details" align="end">
  {#snippet trigger({ open, toggle })}<IconButton icon="info" label="Details" expanded={open} onclick={toggle} />{/snippet}
  <p>…</p>
</Popover>
```

## StackBar, TimeChart
`StackBar` is one bar cut into `parts` (`{ value, label, color }`), `share` long (0 to 1) next to the others of its list; it needs `format`, `label` and a legend near it.
`TimeChart` draws `bars` (`{ value, axis, before? }`) and lets the user pick a span: `selected`, `onselect`, `onzoom` (Enter), `describe(first, last)` for the tip, `highlight` for one row's share of each bar, `peak` and `start` for a word on the highest bar and on where the data begins. The keys are in `timeChart.ts`.

## Input, Textarea, Field
`Input` takes `type` (`text` \| `search` \| `password` \| `number` \| `url` \| `date`), `class`, and passes everything else (placeholder, oninput, onkeydown, min/max…) to the element; typed like a native input. `Textarea` is the same for `<textarea>`, plus `autosize` (with `minRows` 3, `maxRows` 20): the height follows the text, capped at `maxRows` or 40% of the window, then it scrolls. `Field` takes `label` (or a `caption` snippet for rich text), `hint`, `variant` (`default` \| `os`).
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
Add it when the same control exists three or more times. Put it in `lib/ui/`, export it from `index.ts`, document it here, show it in `src/kit/Gallery.svelte`, reuse
`Icon` and the existing theme classes (so it looks identical to what it replaces), and migrate the existing copies in the same change.
`gallery.test.ts` fails when a control is in neither place. `uiKit.test.ts` fails on any raw `<select>`, `ws-btn-*` button, icon button,
card, dialog, segmented choice, search box, panel toggle, `window.confirm` or typed symbol (💬 ▶ ✓ ↻ ×) outside `lib/ui`,
and on a side panel that grows its own `<aside>`, dock or `ResizeHandle` instead of living in the `SideDock`.

## Tokens
The kit's components, and every other style, take their values from `lib/theme/tokens.css`. Nothing else defines them.
Write a colour as a token, `color: var(--muted)`. For a token at some opacity, write
`color-mix(in srgb, var(--primary) 16%, transparent)`, not `rgba(217, 164, 65, 0.16)`.

| Group | Tokens | Use for |
|---|---|---|
| Surfaces, dark to light | `--surface-deep` · `--surface-sunken` · `--surface-input` · `--bg` · `--surface-panel` · `--surface-field` · `--surface-raised` · `--surface` · `--surface-lift` · `--surface-hover` · `--surface-chosen` | figures · code and terminals · prompt and filters · the page · pickers and side panels · secondary fields · menus, popovers and cards · panels · the user's bubble · hover · a selected card or row |
| Selection | `--surface-selected` (amber wash), `--surface-highlight` (amber-tinted solid) | a chosen row or option; the current row or a drop target |
| Lines | `--hairline`, `--border`, `--border-strong` | the few dividers inside one region; floating edges; fields and focus |
| Frame and rest | `--frame`, `--fill`, `--fill-hover` | the darker region around the work; what a control rests on instead of an outline |
| Text | `--text`, `--muted`, `--faint`, `--text-bright`, `--text-warm`, `--text-unread`, `--text-code` | body text; secondary text; hints; active tabs; amber chips; unread names; logs and preformatted output |
| Brand | `--primary`, `--primary-2`, `--accent`, `--primary-text` (on an amber wash), `--on-primary` (on a solid amber fill) | selection, focus and the main action |
| Status | `--ok`, `--warn`, `--error`, `--info`, `--error-text`, `--error-bright` | outcomes; a wash of a status colour takes its `-text` colour on top |
| Run state and diffs | `--running`, `--live`, `--env-up`, `--diff-add`, `--diff-add-text`, `--diff-del` | running sessions, live reviews, a started environment, added and removed lines |
| Kinds | `--stage-env`, `--stage-pr`, `--subagent`, `--subagent-text`, `--quote-text`, `--lead-workspace-master(-text)`, `--lead-master(-text)` | things that keep their own hue everywhere they appear |
| Washes | `--neutral`, `--black`, `--white` | only at an opacity (`--neutral` for hover and tab washes, `--black` for shadows and scrims), or white behind images |
| Type | `--type-page` 18 · `--type-section` 15 · `--type-control` 13 · `--type-hint` 12 · `--type-code` 12 · `--type-micro` 11 | page title · card, section and dialog titles · names, buttons, fields and rows (the default) · explanations and facts beside something · code, paths, branches and commands in `--mono` · counters in a badge, nothing to read |
| Faces | `--sans`, `--mono` | everything · only code, paths, branches, commands, ids and aligned numbers |
| Sizes | `--ctl-sm` 24px, `--ctl-md` 30px, `--chat-prompt-size`, `--chat-agent-size` | control heights; conversation text |

The type and control sizes follow the user's text size (`--type-scale`, Settings → App), so a px size in a style is a bug.

`lib/theme/tokens.test.ts` counts the literal colours, px font sizes and numeric z-index values in every style file
outside `tokens.css`, and fails when a file goes past its count in `tokens.baseline.json`. A new colour needs a new
token (named for its purpose, not its hue) or an existing one. After you remove literals, lower the baseline with
`$env:UPDATE_TOKEN_BASELINE='1'; npx vitest run --config vitest.config.ts src/lib/theme/tokens.test.ts` (from
`apps/desktop`). That command can only lower counts. `typeRules.test.ts` refuses capitals and spaced letters.

## LineList, LineRow
`LineList` props: `label` (the small line above), `ariaLabel`, `compact` (no label and no rule, for a list under a tool call), `class`, children = the rows, snippet `foot` (what the block needs under its rows, e.g. a run bar). `LineRow` props: `title`, `hint` (gives way to an ellipsis before the title does), `tag` (faint, at the end), `tone` (`running` | `needs` | `error`, colours the hint), `pressed` (set it and the row is a toggle: a picked row gets the amber frame and opens to its whole hint; leave it unset for a row that just opens something), `disabled`, `tip` (hover text, the app's tooltip), `onclick`, snippets `lead` (the mark), `badge` (a chip before the title, e.g. a session's stage; `title` may then be empty) and `extra` (drawn under a picked row).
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
