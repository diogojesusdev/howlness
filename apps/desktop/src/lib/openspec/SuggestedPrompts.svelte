<script lang="ts">
import type { ChangeRepos, ChecksReport, OpenSpecOverview, SessionSummary } from '@howlness/protocol';
import Button from '../ui/Button.svelte';
import { chatStore } from '../store.svelte';
const store = chatStore();
import { leadRole } from '../orchestration';
import { ChangeWatch, fetchChecks, fetchOverview, fetchRepos, onOpenSpecChanged } from './openspec.svelte';
import { changeMasterSuggestions, leadAskList, workspaceMasterSuggestions, type AskItem, type SuggestedPrompt } from './suggestedPrompts';

/**
 * Deterministic suggested prompts (up to 5) for OpenSpec Change Master and Workspace Master sessions. In the default
 * `row` variant they sit above the composer; `card` stacks them inside a clean lead's empty card, under its "Things you
 * can ask it" heading, followed by the role's example asks (never for an archived change: it offers only its read-only
 * archived suggestions, ADR-0024). Outside an OpenSpec workspace a Workspace Master has no state to suggest from, so its
 * card holds the examples alone. Clicking any entry sends its prompt straight into the session.
 */
let {
  session,
  onSend,
  variant = 'row',
  examples = [],
}: {
  session: SessionSummary;
  onSend: (text: string) => Promise<void>;
  variant?: 'row' | 'card';
  /** Example asks appended to the state-driven suggestions in the `card` variant. */
  examples?: string[];
} = $props();

const role = $derived(leadRole(session));
const scopeId = $derived(session.scopeId);
const change = $derived(role === 'change master' ? (session.openspec?.change ?? null) : null);
const planning = $derived(!!store.scope(scopeId)?.openspec);

const watch = new ChangeWatch();
let checks = $state<ChecksReport | null>(null);
let repos = $state<ChangeRepos | null>(null);
let overview = $state<OpenSpecOverview | null>(null);
let overviewFailed = $state(false);
let sending = $state<string | null>(null);

$effect(() => {
  void session.id;
  sending = null;
});

$effect(() => {
  if (role !== 'change master' || !change) return;
  const s = scopeId;
  const c = change;
  const stopWatch = watch.attach(s, c);
  let cancelled = false;
  checks = null;
  repos = null;
  const loadChecks = () => {
    void fetchChecks(s, c).then((data) => {
      if (!cancelled) checks = data;
    }).catch(() => {});
    void fetchRepos(s, c).then((data) => {
      if (!cancelled) repos = data;
    }).catch(() => {});
  };
  loadChecks();
  const stopEvents = onOpenSpecChanged(s, (changed) => {
    if (!changed || changed === c) loadChecks();
  });
  return () => {
    cancelled = true;
    stopWatch();
    stopEvents();
  };
});

$effect(() => {
  if (role !== 'workspace-master' || !planning) return;
  const s = scopeId;
  let cancelled = false;
  overview = null;
  overviewFailed = false;
  const load = () => {
    void fetchOverview(s).then((data) => {
      if (!cancelled) overview = data;
    }).catch(() => {
      if (!cancelled) overviewFailed = true;
    });
  };
  load();
  const stopEvents = onOpenSpecChanged(s, () => load());
  return () => {
    cancelled = true;
    stopEvents();
  };
});

const items = $derived.by<SuggestedPrompt[]>(() => {
  const allSessions = store.app?.sessions ?? [];
  if (role === 'change master' && change) {
    if (!watch.detail && !watch.error) return [];
    const changeSessions = allSessions.filter((item) => item.scopeId === scopeId && item.openspec?.change === change);
    return changeMasterSuggestions({
      detail: watch.detail,
      checks,
      repos,
      sessions: changeSessions,
      selfId: session.id,
    });
  }
  if (role === 'workspace-master') {
    if (!overview) return [];
    const scopeSessions = allSessions.filter((item) => item.scopeId === scopeId);
    return workspaceMasterSuggestions({
      changes: overview.changes,
      archivedCount: overview.archived.length,
      sessions: scopeSessions,
      selfId: session.id,
    });
  }
  return [];
});

const archived = $derived(role === 'change master' && !!watch.detail?.archived);
const asks = $derived.by<AskItem[]>(() => {
  if (variant !== 'card') return items;
  // An archived change offers only its read-only suggestions, never the stage-oriented example asks; while the detail
  // is loading, wait so no stage prompt flashes before the archived state is known.
  if (role === 'change master' && !watch.detail && !watch.error) return [];
  // Likewise the Workspace Master's state-driven rows go first, so wait for them instead of pushing the examples down.
  if (role === 'workspace-master' && planning && !overview && !overviewFailed) return [];
  return leadAskList(items, archived ? [] : examples);
});

async function pick(item: AskItem) {
  if (sending !== null) return;
  sending = item.prompt;
  try {
    await onSend(item.prompt);
  } catch {
    // ChatView's send already toasts the failure.
  } finally {
    if (sending === item.prompt) sending = null;
  }
}
</script>

{#if variant === 'card'}
  {#each asks as item (item.prompt)}
    <li class="os-ask-item" class:master={role === 'change master'}>
      <Button size="sm" quiet class="os-ask-btn" icon={item.icon}
        title={item.prompt !== item.label ? item.prompt : undefined}
        busy={sending === item.prompt}
        disabled={sending !== null}
        onclick={() => void pick(item)}>
        {#if item.quote}<span class="os-ask-quote">{item.label}</span>{:else}{item.label}{/if}
      </Button>
    </li>
  {/each}
{:else if items.length > 0}
  <div class="os-suggest" class:master={role === 'change master'} class:orch={role === 'workspace-master'}
    role="group" aria-label="Suggested prompts">
    <span class="os-suggest-label">Suggested</span>
    {#each items as item (item.label)}
      <Button size="sm" icon={item.icon} class="os-suggest-btn"
        title={item.prompt !== item.label ? item.prompt : undefined}
        busy={sending === item.prompt}
        disabled={sending !== null}
        onclick={() => void pick(item)}>
        {item.label}
      </Button>
    {/each}
  </div>
{/if}

<style>
  .os-suggest {
    --lead: var(--lead-workspace-master);
    --lead-text: var(--lead-workspace-master-text);
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
    padding: 2px 0 4px;
  }
  .os-suggest.master {
    --lead: var(--lead-master);
    --lead-text: var(--lead-master-text);
  }
  .os-suggest-label {
    font-size: var(--type-hint);
    color: var(--lead-text);
    opacity: 0.85;
    margin-right: 2px;
  }
  /* A quiet shortcut above the composer, one size under the kit's small button and with tighter edges: four of them
     then sit on one line instead of dropping to a second, while the target stays 24px tall. */
  .os-suggest :global(.os-suggest-btn) {
    border-color: transparent;
    background: color-mix(in srgb, var(--lead) 10%, var(--bg-soft));
    color: var(--text);
    gap: 4px;
    padding: 2px 8px;
    min-height: 24px;
    font-size: var(--type-hint);
  }
  .os-suggest :global(.os-suggest-btn:hover:not(:disabled)) {
    border-color: transparent;
    background: color-mix(in srgb, var(--lead) 20%, var(--bg-soft));
    color: var(--lead-text);
  }
  /* The card's ask list: the same prompt buttons as the Suggested strip, stacked as full-row targets that wrap their
     text instead of clipping it in a narrow pane. */
  .os-ask-item { --lead: var(--lead-workspace-master); --lead-text: var(--lead-workspace-master-text); min-width: 0; }
  .os-ask-item.master { --lead: var(--lead-master); --lead-text: var(--lead-master-text); }
  .os-ask-item :global(.os-ask-btn) {
    width: 100%;
    justify-content: flex-start;
    gap: 5px;
    padding: 3px 8px;
    min-height: 24px;
    font-size: var(--type-hint);
    line-height: 1.45;
    white-space: normal;
    text-align: left;
    border-color: transparent;
    background: color-mix(in srgb, var(--lead) 8%, transparent);
    color: var(--text);
  }
  .os-ask-item :global(.os-ask-btn .hl-icon) { flex: none; color: var(--lead-text); }
  .os-ask-item :global(.os-ask-btn:hover:not(:disabled)),
  .os-ask-item :global(.os-ask-btn:focus-visible) {
    background: color-mix(in srgb, var(--lead) 18%, transparent);
    color: var(--lead-text);
  }
  .os-ask-item :global(.os-ask-btn:focus-visible) { border-color: var(--border-strong); }
  .os-ask-quote::before { content: '“'; color: var(--faint); }
  .os-ask-quote::after { content: '”'; color: var(--faint); }
</style>
