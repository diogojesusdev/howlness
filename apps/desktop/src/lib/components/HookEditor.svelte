<script lang="ts">
import Switch from '../ui/Switch.svelte';
import { confirmAction } from '../ui/confirm.svelte';
import {
  HOOK_ACTIONS,
  HOOK_FILTERS,
  HOOK_FREQUENCIES,
  HOOK_GROUPS,
  HOOK_RUN_MODES,
  HOOK_VARIABLE_INFO,
  HOOK_SESSION_KINDS,
  HOOK_TRIGGERS,
  actionsFor,
  describeHook,
  hookRunMode,
  hookTrigger,
  hookVarToken,
  lintHook,
  resolveRunAs,
  validateHook,
  variablesFor,
  type HookActionId,
  type HookDefinition,
  type HookFilterId,
  type HookInfo,
  type HookRunAs,
  type HookRunRecord,
  type HookSessionKind,
  type HookTriggerSpec,
  type RepoTarget,
} from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import { blankHook, brainstormPrompt, definitionOf, outcomeLabel, outcomeTone } from '../hooks';
import { effortOptions, effortValue } from '../modelEffort';
import Button from '../ui/Button.svelte';
import Field from '../ui/Field.svelte';
import IconButton from '../ui/IconButton.svelte';
import Input from '../ui/Input.svelte';
import Select from '../ui/Select.svelte';
import Textarea from '../ui/Textarea.svelte';
import Chip from '../ui/Chip.svelte';
import Icon from './Icon.svelte';
import RepoPicker from './RepoPicker.svelte';

let { hook = null, onClose, onSaved }: { hook?: HookInfo | null; onClose: () => void; onSaved?: () => void } = $props();

/** A hook howlness ships, as shipped or as the user changed it: saving keeps an edit Revert to original undoes. */
const shipped = $derived(hook?.origin === 'builtin' || !!hook?.overrides);

// The form edits a copy; nothing is written until Save.
let draft = $state<HookDefinition>(hook ? definitionOf(hook) : blankHook());
let busy = $state(false);
let error = $state<string | null>(null);
let raw = $state<string | null>(null);
let addingScope = $state(false);
let promptEl = $state<HTMLTextAreaElement | null>(null);
let suggestions = $state<{ tools: string[]; agents: Array<{ id: string; name: string }>; steps: string[] }>({ tools: [], agents: [], steps: [] });

$effect(() => {
  void api.get<typeof suggestions>(`/api/hooks/suggestions?cwd=${encodeURIComponent(store.cwd)}`).then((data) => (suggestions = data)).catch(() => undefined);
});

const triggerIds = $derived(draft.triggers.map((spec) => spec.on));
const offered = $derived(actionsFor(triggerIds));
// An action that no longer fits after a trigger changed is dropped, so the form never saves what the engine refuses.
$effect(() => {
  const keep = draft.actions.filter((action) => offered.includes(action));
  if (keep.length !== draft.actions.length) draft.actions = keep;
});
const variables = $derived(variablesFor(triggerIds));
const errors = $derived(validateHook(draft));
const hints = $derived(lintHook(draft).filter((item) => item.level !== 'error' || !errors.includes(item.text)));
const sentence = $derived(describeHook(draft));
const mode = $derived(resolveRunAs(draft));
const modeInfo = $derived(hookRunMode(mode));
const modeOptions: Array<{ id: HookRunAs; label: string }> = [{ id: 'auto', label: 'Auto' }, ...HOOK_RUN_MODES.map((item) => ({ id: item.id, label: item.label }))];
const waitOptions = [
  { value: 'auto', label: 'Auto', hint: 'Waits only when the hook can refuse, allow or rewrite what happens next.' },
  { value: 'yes', label: 'Always wait', hint: 'The session holds until the hook has finished.' },
  { value: 'no', label: 'Never wait', hint: 'The hook runs in the background; its notes reach the agent when it ends.' },
];
const frequencyOptions = HOOK_FREQUENCIES.map((item) => ({ value: item.id, label: item.label }));
let trying = $state(false);
let tried = $state<HookRunRecord | null>(null);
const has = (action: HookActionId) => draft.actions.includes(action);
const needsReason = $derived(has('deny') || has('allow') || has('ask'));
const usesModel = $derived(!!draft.prompt.trim());

const triggerOptions = HOOK_TRIGGERS.map((trigger) => ({
  value: trigger.id,
  label: trigger.label,
  hint: `${HOOK_GROUPS.find((group) => group.id === trigger.group)?.label} · ${trigger.description}`,
  keywords: trigger.id,
}));
const modelOptions = $derived([
  { value: 'auto', label: 'Auto (fast and cheap)', hint: 'Claude Haiku, then Gemini Flash, then GPT mini' },
  ...(store.app?.models ?? []).map((model) => ({ value: `${model.provider}/${model.id}`, label: model.name || model.id, hint: model.provider })),
]);
const efforts = $derived(effortOptions(store.app?.models ?? [], draft.model));
const toolOptions = [
  { value: 'none', label: 'Answer only (no tools)', hint: 'One quick model call: cheapest and fastest.' },
  { value: 'read-only', label: 'Read the session\'s files', hint: 'A hidden session that can read but never change anything.' },
  { value: 'session', label: 'Act like the session', hint: 'A hidden session with the session\'s folder and approval mode, never more.' },
];
const agentOptions = $derived([{ value: '', label: 'Default' }, ...suggestions.agents.map((agent) => ({ value: agent.id, label: agent.name }))]);
const SCHEDULE_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const list = (value: string): string[] => value.split(',').map((item) => item.trim()).filter(Boolean);
const filterInfo = (id: HookFilterId) => HOOK_FILTERS.find((filter) => filter.id === id)!;

function setTrigger(index: number, on: string): void {
  draft.triggers[index] = { on: on as HookTriggerSpec['on'] };
}

function setNumber(spec: HookTriggerSpec, key: 'idleMinutes' | 'minTurnMinutes' | 'percent' | 'usd' | 'credits' | 'minutes', value: string): void {
  const parsed = Number(value);
  if (value.trim() === '' || !Number.isFinite(parsed)) delete spec[key];
  else spec[key] = parsed;
}

function scheduleKind(spec: HookTriggerSpec): 'every' | 'daily' | 'weekly' {
  if (spec.schedule?.everyMinutes) return 'every';
  return spec.schedule?.day != null ? 'weekly' : 'daily';
}

function setScheduleKind(spec: HookTriggerSpec, kind: string): void {
  spec.schedule = kind === 'every' ? { everyMinutes: 60 } : kind === 'weekly' ? { at: '09:00', day: 1 } : { at: '09:00' };
}

function toggleAction(action: HookActionId): void {
  draft.actions = has(action) ? draft.actions.filter((item) => item !== action) : [...draft.actions, action];
}

function toggleKind(kind: HookSessionKind): void {
  const when = (draft.when ??= {});
  const kinds = when.sessionKinds ?? [];
  when.sessionKinds = kinds.includes(kind) ? kinds.filter((item) => item !== kind) : [...kinds, kind];
  if (!when.sessionKinds.length) delete when.sessionKinds;
}

function setMode(id: HookRunAs): void {
  if (id === 'auto') delete draft.runAs;
  else draft.runAs = id;
  // Reminder modes only advise: drop the actions they cannot take so the form stays valid.
  if (id === 'self-check' || id === 'self-check-wait') draft.actions = draft.actions.filter((action) => !['allow', 'deny', 'ask', 'modify-args', 'rewrite-prompt', 'rewrite-reply', 'edit-result', 'redo', 'drop-findings'].includes(action));
}

/** Runs the hook as it is in the form on sample values; nothing it decides is applied. */
async function tryIt(): Promise<void> {
  trying = true;
  tried = null;
  try {
    tried = await store.dryRunHook($state.snapshot(draft) as HookDefinition);
  } catch (cause) {
    store.toast('error', cause instanceof Error ? cause.message : String(cause));
  } finally {
    trying = false;
  }
}

/** Puts a value token (`⟦hookvar:name⟧`) where the cursor is in the prompt. */
function insertVariable(name: string): void {
  const token = hookVarToken(name);
  const el = promptEl;
  const at = el ? el.selectionStart : draft.prompt.length;
  const end = el ? el.selectionEnd : at;
  draft.prompt = `${draft.prompt.slice(0, at)}${token}${draft.prompt.slice(end)}`;
  queueMicrotask(() => {
    el?.focus();
    el?.setSelectionRange(at + token.length, at + token.length);
  });
}

function addScope(target: RepoTarget): void {
  if (target.kind === 'repo') draft.scope.repos = [...new Set([...(draft.scope.repos ?? []), `${target.host}/${target.repo}`])];
  else draft.scope.folders = [...new Set([...(draft.scope.folders ?? []), target.path])];
  if (draft.scope.mode === 'all') draft.scope.mode = 'include';
}

function removeScope(kind: 'repos' | 'folders', value: string): void {
  draft.scope[kind] = (draft.scope[kind] ?? []).filter((item) => item !== value);
}

async function save(): Promise<void> {
  if (errors.length) return;
  busy = true;
  error = null;
  try {
    const saved = await store.saveHook(hook?.id ?? null, $state.snapshot(draft) as HookDefinition);
    store.toast('info', `Saved ${saved.name}`);
    (onSaved ?? onClose)();
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy = false;
  }
}

async function switchVersion(action: 'revert' | 'restore'): Promise<void> {
  if (!hook) return;
  busy = true;
  try {
    await store.switchHookVersion(hook.id, action);
  } finally {
    busy = false;
  }
}

async function remove(): Promise<void> {
  if (!hook || !(await confirmAction({ title: `Delete “${hook.name}”?`, body: `Its file is removed from ${store.hooksDir}. This cannot be undone.`, action: 'Delete hook', tone: 'danger' }))) return;
  await store.deleteHook(hook.id);
  onClose();
}

async function openRaw(): Promise<void> {
  if (!hook) return;
  raw = await store.hookFile(hook.id);
}

async function saveRaw(): Promise<void> {
  if (!hook || raw === null) return;
  busy = true;
  try {
    const saved = await store.saveHookFile(hook.id, raw);
    if (saved.errors.length) store.toast('warn', `Saved, but it will not run until fixed: ${saved.errors.join(' ')}`);
    else store.toast('info', `Saved ${saved.name}`);
    onClose();
  } finally {
    busy = false;
  }
}

/** Hands the hook (as it is in the form) to a new session to talk it through. */
async function discuss(): Promise<void> {
  const what = [draft.description, draft.prompt].filter((text) => text?.trim()).join('\n\n');
  const extra = `I already have a draft${hook ? ` (${hook.path})` : ''}:\n\n\`\`\`json\n${JSON.stringify($state.snapshot(draft), null, 2)}\n\`\`\``;
  await store.brainstormHook({
    prompt: brainstormPrompt({ when: draft.triggers.map((spec) => hookTrigger(spec.on)?.label ?? spec.on).join(', '), what, extra }),
    model: store.picks.model,
    thinking: store.picks.thinking,
    presetId: store.picks.presetId,
  });
}
</script>

<form class="hk-editor" aria-label={hook ? `Edit ${hook.name}` : 'New agentic hook'} onsubmit={(event) => { event.preventDefault(); void save(); }}>
  <header class="hk-editor-head">
    <span class="hk-editor-title"><Icon name="zap" size={13} /> {hook ? hook.name : 'New agentic hook'}</span>
    {#if shipped}<span class="ws-faint small hk-path">Ships with howlness{hook?.edit?.edited ? ' · edited' : ''}</span>
    {:else if hook}<span class="ws-faint small hk-path" title={hook.path}>{hook.path}</span>{/if}
    {#if !hook}<span class="grow"></span>{/if}
    {#if hook}<Button size="sm" icon="file-code" pressed={raw !== null} onclick={() => (raw === null ? void openRaw() : (raw = null))}>Edit file</Button>{/if}
    <Button size="sm" icon="message-square-plus" title="Start a session with no workspace to work this hook out with the agent" onclick={() => void discuss()}>Discuss in a session</Button>
    <IconButton action="close" label="Close the editor" onclick={onClose} />
  </header>

  {#if raw !== null}
    <Field label={hook?.path ?? ''} hint="YAML frontmatter for the settings, the prompt below it. A file with problems is kept but not run.">
      <Textarea bind:value={raw} autosize minRows={14} maxRows={40} spellcheck="false" class="hk-raw" />
    </Field>
    <div class="hk-foot">
      <Button variant="primary" action="save" busy={busy} onclick={() => void saveRaw()}>Save file</Button>
      <Button onclick={() => (raw = null)}>Back to the form</Button>
    </div>
  {:else}
    <fieldset class="hk-fields">
    <section class="hk-section" aria-label="Name">
      <div class="hk-grid">
        <Field label="Name"><Input bind:value={draft.name} placeholder="Secret guard" /></Field>
        <Field label="What it is for (optional)"><Input bind:value={draft.description} placeholder="Refuses writes that contain a key or token." /></Field>
      </div>
    </section>

    <section class="hk-section" aria-label="When it runs">
      <h4 class="hk-h"><span class="hk-step">1</span> When it runs</h4>
      {#each draft.triggers as spec, index (index)}
        {@const trigger = hookTrigger(spec.on)}
        <div class="hk-trigger">
          <div class="hk-trigger-head">
            <Select options={triggerOptions} value={spec.on} onchange={(next) => setTrigger(index, next)} ariaLabel="Trigger" />
            {#if trigger}<span class="ws-faint small hk-trigger-desc">{trigger.description}</span>{/if}
            {#if draft.triggers.length > 1}<IconButton icon="x" label="Remove this trigger" onclick={() => draft.triggers.splice(index, 1)} />{/if}
          </div>
          {#if trigger?.filters.length}
            <div class="hk-grid">
              {#each trigger.filters as id (id)}
                {@const info = filterInfo(id)}
                {#if id === 'tools'}
                  <Field label={info.label} hint={info.description}>
                    <Input value={(spec.tools ?? []).join(', ')} list="hk-tools" placeholder="bash, write, edit" spellcheck="false"
                      oninput={(event) => { const value = list(event.currentTarget.value); if (value.length) spec.tools = value; else delete spec.tools; }} />
                  </Field>
                {:else if id === 'paths'}
                  <Field label={info.label} hint={info.description}>
                    <Input value={(spec.paths ?? []).join(', ')} placeholder="src/**, *.env" spellcheck="false"
                      oninput={(event) => { const value = list(event.currentTarget.value); if (value.length) spec.paths = value; else delete spec.paths; }} />
                  </Field>
                {:else if id === 'steps'}
                  <Field label={info.label} hint={info.description}>
                    <Input value={(spec.steps ?? []).join(', ')} list="hk-steps" placeholder="apply, verify" spellcheck="false"
                      oninput={(event) => { const value = list(event.currentTarget.value); if (value.length) spec.steps = value; else delete spec.steps; }} />
                  </Field>
                {:else if id === 'command' || id === 'textMatches'}
                  <Field label={info.label} hint={info.description}>
                    <Input value={spec[id] ?? ''} placeholder={id === 'command' ? 'git commit*' : '(?i)api[_-]?key'} spellcheck="false"
                      oninput={(event) => { const value = event.currentTarget.value.trim(); if (value) spec[id] = value; else delete spec[id]; }} />
                  </Field>
                {:else if id === 'schedule'}
                  <Field label="Runs">
                    <Select value={scheduleKind(spec)} ariaLabel="How often"
                      options={[{ value: 'every', label: 'Every few minutes' }, { value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }]}
                      onchange={(next) => setScheduleKind(spec, next)} />
                  </Field>
                  {#if scheduleKind(spec) === 'every'}
                    <Field label="Every (minutes)"><Input type="number" min={5} value={spec.schedule?.everyMinutes ?? 60}
                      oninput={(event) => (spec.schedule = { everyMinutes: Number(event.currentTarget.value) || 60 })} /></Field>
                  {:else}
                    <Field label="At (HH:MM)"><Input value={spec.schedule?.at ?? '09:00'} placeholder="09:00"
                      oninput={(event) => (spec.schedule = { ...spec.schedule, at: event.currentTarget.value.trim() })} /></Field>
                    {#if scheduleKind(spec) === 'weekly'}
                      <Field label="On"><Select value={String(spec.schedule?.day ?? 1)} ariaLabel="Day"
                        options={SCHEDULE_DAYS.map((label, day) => ({ value: String(day), label }))}
                        onchange={(next) => (spec.schedule = { ...spec.schedule, day: Number(next) })} /></Field>
                    {/if}
                  {/if}
                {:else}
                  {@const key = id as 'idleMinutes' | 'minTurnMinutes' | 'percent' | 'usd' | 'credits' | 'minutes'}
                  <Field label={info.label} hint={info.description}>
                    <Input type="number" min={0} value={spec[key] ?? ''} oninput={(event) => setNumber(spec, key, event.currentTarget.value)} />
                  </Field>
                {/if}
              {/each}
            </div>
          {/if}
        </div>
      {/each}
      <div class="hk-row">
        <Button size="sm" icon="plus" onclick={() => draft.triggers.push({ on: 'after-agent-output' })}>Add a trigger</Button>
        {#if draft.triggers.length > 1}<span class="ws-faint small">With several triggers, only the actions every one of them offers can be picked.</span>{/if}
      </div>
      <details class="hk-more">
        <summary>Only for some sessions</summary>
        <div class="hk-grid">
          <Field label="Session kinds" hint="None picked: every kind.">
            <div class="hk-chips">
              {#each HOOK_SESSION_KINDS as kind (kind)}
                <Button size="sm" pressed={draft.when?.sessionKinds?.includes(kind) ?? false} onclick={() => toggleKind(kind)}>{kind}</Button>
              {/each}
            </div>
          </Field>
          <Field label="Personas" hint="Persona ids, comma separated; empty: every persona.">
            <Input value={(draft.when?.agents ?? []).join(', ')} list="hk-agents" placeholder="developer"
              oninput={(event) => { const value = list(event.currentTarget.value); draft.when ??= {}; if (value.length) draft.when.agents = value; else delete draft.when.agents; }} />
          </Field>
          <Field label="Text matches" hint="A regular expression on the trigger's text (the command, the reply…).">
            <Input value={draft.when?.textMatches ?? ''} placeholder="(?i)secret" spellcheck="false"
              oninput={(event) => { const value = event.currentTarget.value.trim(); draft.when ??= {}; if (value) draft.when.textMatches = value; else delete draft.when.textMatches; }} />
          </Field>
        </div>
      </details>
    </section>

    <section class="hk-section" aria-label="What it does">
      <h4 class="hk-h"><span class="hk-step">2</span> What it may do</h4>
      {#if offered.length}
        <div class="hk-chips" role="group" aria-label="Actions">
          {#each HOOK_ACTIONS.filter((action) => offered.includes(action.id)) as action (action.id)}
            <Button size="sm" pressed={has(action.id)} title={`${action.description}${action.needsModel ? ' Needs a prompt.' : ''}`} onclick={() => toggleAction(action.id)}>
              {#if has(action.id)}<Icon name="check" size={11} />{/if}{action.label}
            </Button>
          {/each}
        </div>
      {:else}
        <p class="ws-faint small">These triggers share no action. Remove one, or make two hooks.</p>
      {/if}
      <div class="hk-grid">
        {#if has('run-command')}
          <Field label="Command" hint={'Runs in the session\'s folder first; its output is {{command.output}} in the prompt.'}>
            <Input bind:value={draft.command} placeholder="npm run format && git add -u" spellcheck="false" />
          </Field>
        {/if}
        {#if needsReason}
          <Field label={usesModel ? 'Default reason (optional)' : 'Reason the agent is told'}><Input bind:value={draft.reason} placeholder="Writes to this folder are off-limits." /></Field>
        {/if}
        {#if has('inject-context')}<Field label={usesModel ? 'Default note (optional)' : 'Note for the agent'}><Input bind:value={draft.context} /></Field>{/if}
        {#if has('notify')}<Field label={usesModel ? 'Default notification (optional)' : 'Notification'}><Input bind:value={draft.notify} placeholder="The session finished" /></Field>{/if}
        {#if has('write-memory')}<Field label={usesModel ? 'Default memory line (optional)' : 'Memory line'}><Input bind:value={draft.memory} /></Field>{/if}
        {#if has('send-message') || has('start-session')}<Field label={usesModel ? 'Default message (optional)' : 'Message'}><Input bind:value={draft.message} /></Field>{/if}
        {#if has('switch-model')}<Field label="Switch to"><Select options={modelOptions.slice(1)} value={draft.switchTo ?? ''} placeholder="Pick a model" onchange={(next) => (draft.switchTo = next)} /></Field>{/if}
        {#if has('update-todos')}
          <Field label={usesModel ? 'Default todos (optional, comma separated)' : 'Todos (comma separated)'}>
            <Input value={(draft.todos ?? []).join(', ')} oninput={(event) => { const value = list(event.currentTarget.value); if (value.length) draft.todos = value; else delete draft.todos; }} />
          </Field>
        {/if}
      </div>
    </section>

    <section class="hk-section" aria-label="How it runs">
      <h4 class="hk-h"><span class="hk-step">3</span> How it runs</h4>
      <div class="hk-chips" role="group" aria-label="Run mode">
        {#each modeOptions as option (option.id)}
          <Button size="sm" pressed={(draft.runAs ?? 'auto') === option.id} title={option.id === 'auto' ? 'Pick from the prompt and tools' : hookRunMode(option.id)?.summary}
            onclick={() => setMode(option.id)}>{#if (draft.runAs ?? 'auto') === option.id}<Icon name="check" size={11} />{/if}{option.label}</Button>
        {/each}
      </div>
      {#if modeInfo}
        <p class="ws-faint small hk-mode-note">
          {#if (draft.runAs ?? 'auto') === 'auto'}<strong>Auto: {modeInfo.label}.</strong>{:else}<strong>{modeInfo.label}.</strong>{/if}
          {modeInfo.summary} <span class="hk-cost">{modeInfo.cost}.</span>
        </p>
      {/if}
    </section>

    <section class="hk-section" aria-label="Prompt">
      <h4 class="hk-h"><span class="hk-step">4</span> Prompt <span class="ws-faint small hk-h-note">{modeInfo?.needsPrompt ? 'what the model or the agent reads' : 'optional: without one, the hook takes its actions as written, with no model'}</span></h4>
      <Textarea bind:value={draft.prompt} bind:el={promptEl} autosize minRows={4} maxRows={16} spellcheck="false"
        placeholder={'Look at ⟦hookvar:tool.args⟧. If it writes a real credential, deny it and say which line; otherwise answer none.'} />
      <div class="hk-vars" aria-label="Values you can insert">
        <span class="ws-faint small">Insert a value:</span>
        {#each variables as name (name)}
          <button type="button" class="hk-var" title={`${HOOK_VARIABLE_INFO[name] ?? name}: inserts ${hookVarToken(name)}`} onclick={() => insertVariable(name)}>{name}</button>
        {/each}
      </div>
      {#if mode !== 'inline'}<p class="ws-faint small hk-mode-note">The hook always gets every value of the trigger and the session's links too; insert one only to point at it.</p>{/if}
      {#if usesModel}
        <div class="hk-grid hk-model">
          <Field label="Model"><Select options={modelOptions} value={draft.model} onchange={(next) => { draft.model = next; draft.effort = effortValue(store.app?.models ?? [], next, draft.effort); }} ariaLabel="Model" /></Field>
          <Field label="Effort"><Select options={efforts} value={effortValue(store.app?.models ?? [], draft.model, draft.effort)} onchange={(next) => (draft.effort = next)} ariaLabel="Effort" /></Field>
          <Field label="The hook can"><Select options={toolOptions} value={draft.tools} onchange={(next) => (draft.tools = next as HookDefinition['tools'])} ariaLabel="What the hook's model can do" /></Field>
          {#if draft.tools !== 'none'}
            <Field label="Persona"><Select options={agentOptions} value={draft.agent ?? ''} onchange={(next) => (draft.agent = next || null)} ariaLabel="Persona" /></Field>
          {/if}
        </div>
      {/if}
    </section>

    <section class="hk-section" aria-label="Where it runs">
      <h4 class="hk-h"><span class="hk-step">5</span> Where it runs</h4>
      <div class="hk-row">
        <Select ariaLabel="Scope" value={draft.scope.mode}
          options={[{ value: 'all', label: 'Every workspace' }, { value: 'include', label: 'Only these repos and folders' }, { value: 'exclude', label: 'Every workspace except these' }]}
          onchange={(next) => (draft.scope.mode = next as HookDefinition['scope']['mode'])} />
        <Switch checked={draft.scope.noWorkspace ?? draft.scope.mode !== 'include'} label="Sessions with no workspace too" text="Sessions with no workspace too"
          onchange={(next) => (draft.scope.noWorkspace = next)} />
      </div>
      {#if draft.scope.mode !== 'all'}
        <div class="hk-chips">
          {#each draft.scope.repos ?? [] as repo (repo)}
            <Chip variant="tag" title="Every clone and worktree of this repo"><Icon name="git-branch" size={11} />{repo}
              <IconButton bare size="sm" icon="x" label={`Remove ${repo}`} onclick={() => removeScope('repos', repo)} /></Chip>
          {/each}
          {#each draft.scope.folders ?? [] as folder (folder)}
            <Chip variant="tag" title={folder}><Icon name="folder" size={11} />{folder}
              <IconButton bare size="sm" icon="x" label={`Remove ${folder}`} onclick={() => removeScope('folders', folder)} /></Chip>
          {/each}
          {#if !addingScope}<Button size="sm" icon="plus" onclick={() => (addingScope = true)}>Add a repo or folder</Button>{/if}
        </div>
        {#if addingScope}
          <RepoPicker submitLabel="Add" onAdd={addScope} onCancel={() => (addingScope = false)} multi
            isAdded={(item) => (draft.scope.repos ?? []).some((repo) => repo.toLowerCase() === `${item.host}/${item.repo}`.toLowerCase())}
            repoHint="Matched by the repo's remote: every clone and worktree of it counts." folderHint="Sessions in this folder or below it." />
        {/if}
      {/if}
    </section>

    <details class="hk-more">
      <summary>Advanced</summary>
      <div class="hk-grid">
        <Field label="Timeout (seconds)" hint="A hook that takes longer is skipped; the session carries on."><Input type="number" min={5} max={900} bind:value={draft.timeoutSec} /></Field>
        <Field label="Send back at most" hint="Times per prompt (redo, send a message)."><Input type="number" min={0} max={10} bind:value={draft.maxRedo} /></Field>
        <Field label="Priority" hint="Higher runs first; a deny stops the rest."><Input type="number" bind:value={draft.priority} /></Field>
        {#if usesModel && draft.tools !== 'none'}<Field label="Context cap (tokens)"><Input type="number" min={8000} step={1000} bind:value={draft.contextLimit} /></Field>{/if}
        <Field label="Wait for it" hint={waitOptions.find((item) => item.value === (draft.wait ?? 'auto'))?.hint}>
          <Select options={waitOptions} value={draft.wait ?? 'auto'} ariaLabel="Wait for it"
            onchange={(next) => { if (next === 'auto') delete draft.wait; else draft.wait = next as 'yes' | 'no'; }} />
        </Field>
        <Field label="How often" hint="Counted per session; once per turn starts again with each message you send.">
          <Select options={frequencyOptions} value={draft.frequency ?? 'always'} ariaLabel="How often"
            onchange={(next) => { if (next === 'always') { delete draft.frequency; delete draft.everyN; } else { draft.frequency = next as HookDefinition['frequency']; if (next === 'every-n') draft.everyN ??= 3; else delete draft.everyN; } }} />
        </Field>
        {#if draft.frequency === 'every-n'}<Field label="Every Nth time (N)"><Input type="number" min={2} bind:value={draft.everyN} /></Field>{/if}
      </div>
    </details>
    </fieldset>

    <p class="small hk-sentence"><Icon name="info" size={12} /> {sentence}</p>
    {#if hints.length}
      <ul class="hk-hints" aria-label="Hints">
        {#each hints as item (item.text)}<li class:err={item.level === 'error'}>{item.text}</li>{/each}
      </ul>
    {/if}
    {#if tried}
      <div class="hk-tried" aria-label="Try it result">
        <Chip tone={outcomeTone(tried.outcome)}>{outcomeLabel(tried.outcome)}</Chip>
        <span class="small">{tried.detail ?? 'Nothing to report.'}</span>
        {#if tried.actions.length}<span class="ws-faint small">{tried.actions.join(' · ')}</span>{/if}
        <span class="ws-faint small">{tried.durationMs} ms · nothing was applied</span>
      </div>
    {/if}

    {#if errors.length || error}
      <div class="banner banner-error small" role="alert">
        {#each errors as item (item)}<div>{item}</div>{/each}
        {#if error}<div>{error}</div>{/if}
      </div>
    {/if}
    <div class="hk-foot">
      <Switch bind:checked={draft.enabled} label="Hook on" text="On" />
      {#if hook?.edit?.edited}
        <Button action="undo" disabled={busy} title="Back to the hook howlness ships. Restore my edit brings yours back until you save again." onclick={() => void switchVersion('revert')}>Revert to original</Button>
      {/if}
      {#if hook?.edit?.canRestore}
        <Button icon="redo" disabled={busy} title="Put back the edit Revert to original replaced." onclick={() => void switchVersion('restore')}>Restore my edit</Button>
      {/if}
      <Button icon="play" busy={trying} disabled={trying || errors.length > 0} title="Run it once on sample values; nothing it decides is applied" onclick={() => void tryIt()}>Try it</Button>
      {#if hook && !shipped}<Button variant="danger" quiet action="delete" disabled={busy} onclick={() => void remove()}>Delete</Button>{/if}
      <span class="grow"></span>
      <Button disabled={busy} onclick={onClose}>Cancel</Button>
      <Button variant="primary" type="submit" icon="save" busy={busy} disabled={busy || errors.length > 0}>{hook ? 'Save changes' : 'Create hook'}</Button>
    </div>
  {/if}

  <datalist id="hk-tools">{#each suggestions.tools as tool (tool)}<option value={tool}></option>{/each}</datalist>
  <datalist id="hk-steps">{#each suggestions.steps as step (step)}<option value={step}></option>{/each}</datalist>
  <datalist id="hk-agents">{#each suggestions.agents as agent (agent.id)}<option value={agent.id}>{agent.name}</option>{/each}</datalist>
</form>

<style>
  .hk-editor { display: grid; gap: 12px; padding: 10px 12px 12px; border: 1px solid var(--primary); background: var(--panel); }
  .hk-editor-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .hk-editor-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; font-size: var(--type-control); white-space: nowrap; flex: none; max-width: 50%; overflow: hidden; text-overflow: ellipsis; }
  .hk-path { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--mono); font-size: var(--type-micro); }
  .hk-section { display: grid; gap: 8px; }
  .hk-fields { display: grid; gap: 12px; border: 0; margin: 0; padding: 0; min-width: 0; }
  .hk-mode-note { margin: 0; }
  .hk-mode-note strong { color: var(--text); font-weight: 600; }
  .hk-cost { color: var(--primary); }
  .hk-sentence { display: flex; align-items: flex-start; gap: 6px; margin: 0; color: var(--text); }
  .hk-hints { margin: 0; padding-left: 18px; font-size: var(--type-hint); color: var(--warn); }
  .hk-hints li.err { color: var(--error); }
  .hk-tried { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 6px 8px; border: 1px dashed var(--border-strong); }
  .hk-h { display: flex; align-items: baseline; gap: 6px; margin: 0; font-size: var(--type-hint); font-weight: 600; }
  .hk-h-note { font-weight: 400; }
  .hk-step { display: inline-grid; place-items: center; width: 16px; height: 16px; border-radius: 50%; background: var(--border-strong); font-size: var(--type-micro); color: var(--text); flex: none; }
  .hk-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr)); gap: 8px 10px; align-items: start; }
  .hk-trigger { display: grid; gap: 8px; padding: 8px; border: 1px solid var(--border); background: var(--bg); }
  .hk-trigger-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .hk-trigger-head :global(.hl-select), .hk-row :global(.hl-select) { min-width: 220px; }
  .hk-trigger-desc { flex: 1; min-width: 0; }
  .hk-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .hk-chips { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
  .hk-vars { display: flex; flex-wrap: wrap; gap: 3px; align-items: center; }
  .hk-var { all: unset; cursor: pointer; font: var(--type-micro) var(--mono); color: var(--muted); border: 1px solid var(--border); padding: 0 5px; line-height: 17px; }
  .hk-var:hover, .hk-var:focus-visible { color: var(--text); border-color: var(--primary); }
  .hk-var:focus-visible { outline: 1px solid var(--primary); }
  .hk-more summary { cursor: pointer; font-size: var(--type-hint); color: var(--muted); padding: 2px 0; }
  .hk-more summary:hover { color: var(--text); }
  .hk-more[open] summary { margin-bottom: 8px; }
  .hk-foot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .hk-editor :global(.hk-raw) { font: var(--type-code) var(--mono); }
</style>
