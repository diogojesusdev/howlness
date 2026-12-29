<script lang="ts">
  /**
   * Hands a combined checks report to a persona session (ADR-0088): pick the categories to act on (the ones with something
   * to fix come ticked) and the persona, and a new session starts with the findings, told to judge each one against the
   * code before it fixes only the real, relevant ones. "Copy the prompt" gives the same text for a session already running.
   */
  import { handoffPrompt, sectionsToFix, STATUS_LABEL, type CombinedReport } from '@howlness/protocol';
  import { CHECK_STATUS_TONE, countsText, handoffPersonas } from '../checkRun';
  import { store } from '../store.svelte';
  import { FALLBACK_STAGE_ICON, stageIconName } from '../openspec/stageStyle';
  import Button from '../ui/Button.svelte';
  import Chip from '../ui/Chip.svelte';
  import Dialog from '../ui/Dialog.svelte';
  import Field from '../ui/Field.svelte';
  import Select from '../ui/Select.svelte';
  import Icon from './Icon.svelte';

  let { report, where = null, label, picked = null, onClose }: {
    report: CombinedReport;
    /** Where the full report lives, so the session can read the rest. */
    where?: string | null;
    /** What was checked: a change name, a branch. */
    label: string;
    /** The check ids to tick first (a reader opened on one check); default: every check with something to fix. */
    picked?: string[] | null;
    onClose: () => void;
  } = $props();

  const fixable = $derived(sectionsToFix(report).map((section) => section.id));
  let ticked = $state<Record<string, boolean>>({});
  let seeded = false;
  $effect(() => {
    if (seeded) return;
    seeded = true;
    const first = picked?.filter((id) => fixable.includes(id)) ?? [];
    ticked = Object.fromEntries((first.length ? first : fixable).map((id) => [id, true]));
  });
  const categories = $derived(report.sections.filter((section) => ticked[section.id]).map((section) => section.id));

  const personas = $derived(handoffPersonas(store.scopePresets.length ? store.scopePresets : store.presets));
  let persona = $state('');
  $effect(() => {
    if (!persona || !personas.some((item) => item.id === persona)) persona = personas[0]?.id ?? '';
  });
  const personaName = $derived(personas.find((item) => item.id === persona)?.name ?? 'a new session');

  let busy = $state(false);
  let error = $state('');
  const prompt = $derived(handoffPrompt({ report, categories, where, label }));

  async function submit(): Promise<void> {
    if (busy || !categories.length) return;
    busy = true;
    error = '';
    try {
      await store.createSession({ prompt, title: `Fix check findings: ${label}`, ...(persona ? { presetId: persona } : {}) }, { inheritPicks: false });
      onClose();
    } catch (failure) {
      error = failure instanceof Error ? failure.message : String(failure);
    } finally {
      busy = false;
    }
  }

  function copy(): void {
    void navigator.clipboard?.writeText(prompt).then(() => store.toast('info', 'Prompt copied: paste it into the session that should act on it'), () => store.toast('error', 'Could not copy the prompt'));
  }
</script>

<Dialog title="Hand off the findings" icon="handoff" width={520} locked={busy} closeLabel="Cancel" onclose={onClose}>
  <p class="ho-note">A new session judges each finding against the code first, then fixes only the real, relevant ones and reports what it skipped and why.</p>
  <fieldset class="ho-list">
    <legend class="ho-legend">Categories to act on</legend>
    {#each report.sections as section (section.id)}
      {@const counts = countsText(section.counts)}
      <label class="ho-row">
        <input type="checkbox" checked={!!ticked[section.id]} disabled={busy} onchange={(event) => (ticked = { ...ticked, [section.id]: event.currentTarget.checked })} />
        <Icon name={stageIconName(section.name) ?? FALLBACK_STAGE_ICON} size={12} />
        <span class="ho-name">{section.name}</span>
        <Chip tone={CHECK_STATUS_TONE[section.status]}>{STATUS_LABEL[section.status]}</Chip>
        {#if counts}<span class="ho-counts">{counts}</span>{/if}
      </label>
    {/each}
  </fieldset>
  <Field label="Persona" hint="Who acts on the findings. The checks themselves changed nothing.">
    <Select options={personas.map((item) => ({ value: item.id, label: item.name, hint: item.description }))} value={persona}
      onchange={(next) => (persona = next)} ariaLabel="Persona of the new session" placeholder="Pick a persona" disabled={busy} />
  </Field>
  {#if error}<p class="ho-error" role="alert">{error}</p>{/if}
  {#snippet footer()}
    <Button quiet action="copy" disabled={!categories.length} title="Copy the prompt, to paste into a session that is already running" onclick={copy}>Copy the prompt</Button>
    <span class="ho-grow"></span>
    <Button onclick={onClose} disabled={busy}>Cancel</Button>
    <Button variant="primary" action="handoff" {busy} disabled={!categories.length} onclick={() => void submit()}>Hand off to {personaName}</Button>
  {/snippet}
</Dialog>

<style>
  .ho-note { margin: 0; color: var(--muted); line-height: 1.45; }
  .ho-list { display: grid; gap: 2px; margin: 0; padding: 0; border: 0; min-width: 0; }
  .ho-legend { padding: 0 0 4px; color: var(--muted); font-size: var(--type-hint); }
  .ho-row { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 3px 4px; cursor: pointer; }
  .ho-row:hover { background: var(--surface-hover); }
  .ho-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
  .ho-counts { flex: none; margin-left: auto; color: var(--muted); font-size: var(--type-hint); }
  .ho-grow { flex: 1 1 auto; }
  .ho-error { margin: 0; color: var(--error); }
</style>
