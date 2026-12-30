<script lang="ts">
/**
 * Every control of the kit in every state, on one page: `http://127.0.0.1:<ui port>/kit.html` of a dev server. A new
 * screen starts here, by finding the control that already does the job. Only the dev server serves it; the app that
 * ships does not contain it. `lib/ui/gallery.test.ts` fails when a control of `lib/ui/index.ts` is missing from it.
 */
import {
  Button, Card, Chip, Choice, CollapseToggle, ConfirmHost, Dialog, EmptyState, Field, Icon, IconButton, Input, LineList, LineRow, Loading,
  MenuButton, MenuItem, Popover, SearchField, Segmented, Select, SideDock, StackBar, Switch, Tab, TabDockPanel, Textarea, TimeChart, confirmAction, confirmDiscard,
} from '../lib/ui';
import { ACTIONS, type ActionName } from '../lib/actions';
import Tooltip from '../lib/components/Tooltip.svelte';
import HowItWorks from '../lib/components/HowItWorks.svelte';
import { TEXT_SIZES, view } from '../lib/view.svelte';

let on = $state(true);
let choice = $state<'low' | 'medium' | 'high'>('medium');
let query = $state('');
let text = $state('');
let picked = $state('one');
let tab = $state('a');
let panel = $state('one');
let panelOpen = $state(true);
let folded = $state(false);
let dialog = $state<'form' | 'viewer' | null>(null);
let answer = $state('');
let span = $state<readonly [number, number] | null>(null);
const chart = [3, 5, 2, 0, 8, 6, 4].map((value, index) => ({ value, before: 4, axis: String(index + 1) }));
const actions = Object.keys(ACTIONS) as ActionName[];
const options = [{ value: 'one', label: 'One' }, { value: 'two', label: 'Two', hint: 'with a hint' }];
</script>

<div class="kit">
  <header class="kit-head"><h1>howlness kit</h1><span class="grow"></span>
    <Segmented size="sm" label="Text size" value={view.textSize} onchange={(next) => view.setTextSize(next)} options={TEXT_SIZES.map(({ value, label }) => ({ value, label }))} />
  </header>

  <Card title="Buttons" as="section">
    <p>One primary per card, dialog or page head. Outlined for every other action. Quiet for headers and rows.</p>
    <div class="kit-row">
      <Button variant="primary">Save</Button><Button>Cancel</Button><Button quiet>Quiet</Button><Button variant="danger" quiet action="delete">Delete all</Button><Button variant="danger">Delete session</Button>
      <Button busy>Working</Button><Button disabled>Disabled</Button><Button pressed>Pressed</Button><Button note="all repos">Two lines</Button>
    </div>
    <div class="kit-row">
      <Button size="sm" variant="primary">Small</Button><Button size="sm">Small</Button><Button size="sm" quiet action="refresh">Refresh</Button>
      <IconButton action="refresh" label="Refresh the list" /><IconButton quiet action="copy" label="Copy the text" /><IconButton bare action="close" label="Close this" /><IconButton size="md" icon="sliders" label="Header size" /><IconButton icon="memory" label="On" active pressed /><IconButton icon="download" label="Busy" busy />
    </div>
  </Card>

  <Card title="Actions" as="section">
    <p>The words and the icon of each action come from <code>lib/actions.ts</code>. Say <code>action="delete"</code>; do not pick an icon.</p>
    <div class="kit-row">{#each actions as name (name)}<span class="kit-action"><IconButton action={name} label={name} />{name}</span>{/each}</div>
  </Card>

  <Card title="Choices" as="section">
    <div class="kit-row"><Switch checked={on} label="A setting" text="On or off: a switch, at the right end of its row" onchange={(next) => (on = next)} /><Switch checked disabled label="Always on" text="Cannot be changed" /></div>
    <div class="kit-row"><Segmented label="Effort" value={choice} onchange={(next) => (choice = next)} options={[{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High', count: 3 }]} /><Select {options} value={picked} onchange={(next) => (picked = next)} ariaLabel="Longer list" /></div>
    <div class="kit-row" role="tablist" aria-label="Views">{#each ['a', 'b'] as id (id)}<Tab variant="sub" role="tab" selected={tab === id} aria-selected={tab === id} onclick={() => (tab = id)}>View {id.toUpperCase()}</Tab>{/each}</div>
    <Choice icon="archive" title="A choice with a consequence" onclick={() => (answer = 'chosen')}>What happens when you pick it.</Choice>
  </Card>

  <Card title="Fields" as="section">
    <SearchField bind:value={query} noun="skills" shown={query ? 3 : undefined} total={31} />
    <Field label="Name" hint="What it is for"><Input bind:value={text} placeholder="A value" /></Field>
    <Field label="Notes"><Textarea bind:value={text} minRows={2} /></Field>
  </Card>

  <Card title="Charts" as="section">
    <p>Bars over time, with a span picked by a click, a drag or the arrow keys; and one bar cut into what it is made of.</p>
    <TimeChart bars={chart} selected={span} onselect={(next) => (span = next)} format={(value) => String(value)} label="Example" peak="the busiest day" describe={(first, last) => [`Day ${first + 1} to ${last + 1}`]} />
    <StackBar label="Example" format={(value) => String(value)} parts={[{ value: 5, label: 'One', color: 'var(--primary)' }, { value: 3, label: 'Two', color: 'var(--stage-env)' }, { value: 1, label: 'Three', color: 'var(--muted)' }]} />
  </Card>

  <Card title="Questions" as="section">
    <p>What can be undone happens at once and offers Undo. What cannot is asked here, never by the browser.</p>
    <div class="kit-row">
      <Button variant="danger" quiet action="delete" onclick={async () => (answer = String(await confirmAction({ title: 'Delete “Fix login timeout”?', body: 'Its conversation is removed for good. Files and worktrees stay on disk.', action: 'Delete session', tone: 'danger' })))}>Delete…</Button>
      <Button onclick={async () => (answer = String(await confirmDiscard('your edits')))}>Leave with unsaved edits</Button>
      <Button onclick={() => (dialog = 'form')}>Open a form</Button><Button onclick={() => (dialog = 'viewer')}>Open a viewer</Button>
      {#if answer}<Chip>answer: {answer}</Chip>{/if}
    </div>
  </Card>

  <Card title="Menus and pop-overs" as="section">
    <div class="kit-row">
      <MenuButton label="More for this row"><MenuItem action="edit">Rename…</MenuItem><MenuItem action="copy">Copy the ID</MenuItem><MenuItem disabled title="Why it is off">Not now</MenuItem><MenuItem action="delete">Delete…</MenuItem></MenuButton>
      <MenuButton label="Add something" text="Add" icon="plus"><MenuItem><Icon name="github" size={14} />From a link</MenuItem></MenuButton>
      <Popover label="Details">{#snippet trigger({ open, toggle })}<Button quiet aria-expanded={open} onclick={toggle}>Details</Button>{/snippet}<p>A few facts.</p></Popover>
    </div>
  </Card>

  <Card title="Status" as="section">
    <div class="kit-row"><Chip>chip</Chip><Chip tone="ok">passed</Chip><Chip tone="warn">needs you</Chip><Chip tone="err">failed</Chip><Chip tone="info">note</Chip><Chip variant="count">3</Chip><Chip variant="tag">tag</Chip><Chip quiet>quiet</Chip><Icon name="sparkles" /></div>
    <Loading what="the changes" />
    <EmptyState line>No skill matches “abc”.</EmptyState>
    <EmptyState icon="blocks" title="No skills yet">Skills teach a session how you like a job done.</EmptyState>
    <HowItWorks id="kit-gallery">What a page is for, in two sentences, until the reader closes it.</HowItWorks>
    <LineList label="Lines"><LineRow title="One item" hint="what about it" tag="faint" onclick={() => {}} /></LineList>
  </Card>

  <Card title="Side panels" as="section">
    <div class="kit-dock">
      {#if folded}<CollapseToggle variant="strip" side="left" collapsed label="example panel" title="Example" onToggle={(next) => (folded = next)} />
      {:else}<CollapseToggle variant="title" side="left" collapsed={false} label="example panel" title="Example" onToggle={(next) => (folded = next)} />{/if}
      <span class="grow"></span>
      <SideDock group="kit" sizeKey="kit"><TabDockPanel id="kit" tabs={[{ id: 'one', title: 'One' }, { id: 'two', title: 'Two' }]} active={panel} onPick={(id) => (panel = id)} open={panelOpen} onToggle={(next) => (panelOpen = next)} ariaLabel="Example">{#snippet body(id: string)}<p class="kit-pad">Body {id}</p>{/snippet}</TabDockPanel></SideDock>
    </div>
  </Card>
</div>

{#if dialog}
  <Dialog title={dialog === 'form' ? 'A form' : 'A viewer'} viewer={dialog === 'viewer'} icon="file-text" width={480} onclose={() => (dialog = null)}>
    <p>The title is on the left, one ✕ on the right, the body scrolls.</p>
    {#snippet footer()}<Button onclick={() => (dialog = null)}>Cancel</Button><Button variant="primary" onclick={() => (dialog = null)}>Save</Button>{/snippet}
  </Dialog>
{/if}
<ConfirmHost />
<Tooltip />

<style>
  .kit { display: grid; gap: 14px; max-width: 960px; margin: 0 auto; padding: 18px; }
  .kit-head, .kit-row, .kit-action { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .kit-action { width: 132px; gap: 6px; color: var(--muted); font-size: var(--type-hint); }
  .kit-dock { display: flex; height: 180px; }
  .kit-pad { padding: 10px; }
  .kit p { margin: 0; color: var(--muted); font-size: var(--type-hint); }
</style>
