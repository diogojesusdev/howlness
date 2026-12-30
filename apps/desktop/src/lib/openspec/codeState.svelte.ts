import type { AddressedStatus, ChangePrComments, ChangePrCommentsEntry, FeatureLinkResult, LocalEnvLink, LocalEnvService, LocalEnvSessionInput, LocalEnvStatus, PrCodeWindow, PrCommentItem } from '@howlness/protocol';
import { keepFresh } from './refresh.svelte';
import { confirmAction } from '../ui/confirm.svelte';
import { runbookSlug, type RunbookEnv } from '@howlness/protocol';
import { store } from '../store.svelte';
import { clusterLink, envAction, envSession, fetchEnv, fetchManifest, fetchPrCode, fetchPrComments, fetchRepoRunbook, fetchRunbook, fetchServiceLog, markPrCommentAddressed, saveManifest, saveRepoRunbook, saveRunbook, triagePrComments } from './envApi';
import { ENV_LABEL, linkSubject, regenerateRunbookPrompt, runbookGateNeeded, runbookSubject } from './repoRunbook';
import { regenerateLinkPrompt } from './linkAction';

/** The on-request MCP server the K8s env sessions need. */
export const KUBERNETES_MCP = 'kubernetes';
import { onOpenSpecChanged } from './openspec.svelte';
import { lastSeen, remember } from './lastSeen';
import { backendDefaults, backendRunbookGenerator } from '@howlness/protocol';
import { contextFitting, contextSelectFields, contextSelectValue } from './stageContext';

/**
 * The live state behind the Code row of the OpenSpec Overview and progress columns, shared by
 * the per-repo lines and the environment toolbar: the change's environment
 * (Phase 5.2: services from `env.json` probed now, the links between them, the
 * runbook and logs, K8s env sessions) and the review comments of its pull
 * requests (Phase 5.5, gh asked once a minute). Each `attach` follows one
 * change and returns its cleanup.
 */

const message = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure));
export const clusterKey = (link: LocalEnvLink): string => JSON.stringify([link.id, link.from, link.to, link.namespace, link.configmap, link.key, link.value, link.unlinkValue]);

/**
 * Services start and stop outside the app, and a cluster link is read again on each tick: 20 s keeps a row honest
 * without spawning kubectl every few seconds.
 */
export const ENV_POLL_MS = 20_000;

/** env.json beside a runbook, as the overlay's env.json view edits it: its text, the version it started from, and its load state. */
export type EnvManifestDoc = { text: string; etag: string; loading: boolean; error: string | null };

/** What stops a K8s runbook draft from starting: shown by K8sRunbookGate instead of opening the draft. */
export interface RunbookGate {
  repo: string;
  stageOn: boolean;
  mcpReady: boolean;
}

/** One repo's runbook draft of one environment. */
export interface RunbookDraftInput {
  scopeId: string;
  change: string | null;
  status: LocalEnvStatus;
  repo: string;
  worktree: string | null;
  env: RunbookEnv;
  current?: string;
}

/**
 * The runbook generator setting picks the model, effort and context size of a drafting session (runbook or link). A
 * field it leaves unset starts on the Defaults for new sessions value the Settings picker shows for it.
 */
function applyGeneratorPicks(): void {
  const settings = store.app?.settings;
  const generator = backendRunbookGenerator(settings, store.backend);
  const defaults = backendDefaults(settings, store.backend);
  const copilot = store.backend === 'copilot';
  const model = generator.model || store.picks.model;
  const window = store.models.find((item) => `${item.provider}/${item.id}` === model)?.contextWindow;
  const context = contextFitting(contextSelectFields(contextSelectValue(generator.context ?? {}, copilot), copilot), window);
  store.picks = {
    ...store.picks,
    ...(generator.model ? { model: generator.model } : {}),
    thinking: generator.thinking || defaults.thinking || 'medium',
    ...context,
  };
}

/**
 * "Generate with AI": a new session's composer gets a prompt to write this repo's runbook of one environment, for
 * the user to edit and send (nothing starts by itself). The K8s one asks for the Kubernetes MCP, which only a
 * session that asks for it gets.
 */
export function draftRunbookSession(input: RunbookDraftInput): void {
  const { scopeId, change, status, repo, worktree, env, current = '' } = input;
  const prompt = regenerateRunbookPrompt({
    env,
    repo,
    worktree,
    envDir: status.dir,
    services: status.services.filter((service) => service.repo === repo && !!service.remote === (env === 'k8s')).map((service) => service.name),
    current,
  });
  store.newSessionIn(scopeId, change ? { change, stage: 'Runbook', subject: runbookSubject(env, repo) } : null, env === 'k8s' ? [KUBERNETES_MCP] : null);
  applyGeneratorPicks();
  store.prefillComposer(null, prompt);
}

/**
 * "Generate with AI" for a repo's runbook: Local drafts at once; a K8s draft needs the K8s env stage on and the
 * Kubernetes MCP preset installed and configured, else returns the gate state for K8sRunbookGate. Null means the
 * drafting session opened.
 */
export async function draftRepoRunbook(input: RunbookDraftInput & { stageOn: boolean }): Promise<RunbookGate | null> {
  if (input.env === 'local') {
    draftRunbookSession(input);
    return null;
  }
  await store.loadMcpPresets();
  const preset = store.mcpPresets.find((item) => item.id === KUBERNETES_MCP);
  const mcpReady = !!preset?.installed && !!preset.configured;
  if (!runbookGateNeeded(input.env, input.stageOn, preset)) {
    draftRunbookSession(input);
    return null;
  }
  return { repo: input.repo, stageOn: input.stageOn, mcpReady };
}

export type EnvDoc = {
  title: string; subtitle: string | null; text: string; markdown: boolean; loading: boolean; error: string | null; etag?: string; runbook?: boolean;
  /** A repo's runbook of one environment: which repo, its checkout, and where the text came from (its own file, or not written yet). */
  repo?: string; worktree?: string | null; runbookEnv?: RunbookEnv; source?: 'repo' | 'new';
  /**
   * The env.json beside this runbook, once the overlay asked for it: the same file for the change's own runbook and
   * every repo's runbook (env.json is one per change env folder).
   */
  manifest?: EnvManifestDoc | null;
};

/** Shows the exact command first: env.json may have been written by an agent. */
const confirmRun = (command: string): Promise<boolean> => confirmAction({
  title: 'Run this command on your computer?',
  body: 'It comes from env.json, which an agent may have written.',
  code: command,
  action: 'Run it',
  icon: 'terminal',
});

export class ChangeEnv {
  env = $state<LocalEnvStatus | null>(null);
  error = $state<string | null>(null);
  busy = $state<string | null>(null);
  clusterResults = $state<Record<string, FeatureLinkResult>>({});
  doc = $state<EnvDoc | null>(null);
  #scopeId = '';
  #change: string | null = null;
  #seq = 0;

  attach(scopeId: string, change: string): () => void {
    this.#scopeId = scopeId;
    this.#change = change;
    this.env = lastSeen<LocalEnvStatus>(`env\n${scopeId}\n${change}`);
    this.error = null;
    this.clusterResults = {};
    void this.load();
    const rest = keepFresh(ENV_POLL_MS, () => this.load());
    const stop = onOpenSpecChanged(scopeId, (changed) => { if (!changed || changed === change) void this.load(); }, 400);
    return () => {
      if (this.#change === change) this.#change = null;
      rest();
      stop();
    };
  }

  async load(): Promise<void> {
    const change = this.#change;
    if (!change) return;
    const mine = ++this.#seq;
    try {
      const next = await fetchEnv(this.#scopeId, change);
      if (change !== this.#change || mine !== this.#seq) return;
      this.env = remember(`env\n${this.#scopeId}\n${change}`, next);
      this.error = null;
    } catch (failure) {
      if (change === this.#change && mine === this.#seq) this.error = message(failure);
    }
  }

  async act(key: string, input: Parameters<typeof envAction>[2], after?: (restart: string | null) => void): Promise<void> {
    const change = this.#change;
    if (this.busy || !change) return;
    this.busy = key;
    try {
      const result = await envAction(this.#scopeId, change, input);
      this.#seq += 1;
      if (change === this.#change) this.env = result.status;
      after?.(result.restart);
    } catch (failure) {
      store.toast('error', message(failure));
    } finally {
      this.busy = null;
    }
  }

  /** A K8s env session for one job: the click is the confirmation of the change it names. */
  async session(key: string, input: LocalEnvSessionInput): Promise<void> {
    const change = this.#change;
    if (this.busy || !change) return;
    this.busy = key;
    try {
      const since = store.navEpoch;
      const started = await envSession(this.#scopeId, change, input);
      await store.openSession(this.#scopeId, started.id, 'expand', since);
    } catch (failure) {
      store.toast('error', message(failure));
    } finally {
      this.busy = null;
    }
  }

  /**
   * env.json is written by the agent: the operator sees the exact command, and the engine runs only that text.
   * `confirmed` skips the question when the caller already showed that command (a popover with a Start button).
   */
  async start(service: LocalEnvService | null, confirmed = false): Promise<void> {
    const command = service ? service.startCommand : this.env?.startAllCommand ?? null;
    if (!command) return;
    if (!confirmed && !(await confirmRun(command))) return;
    return this.act(`start:${service?.name ?? '*'}`, { action: 'start', service: service?.name ?? null, confirm: command });
  }

  async stop(service: LocalEnvService, confirmed = false): Promise<void> {
    const command = service.stopCommand;
    if (!confirmed && command && !(await confirmRun(command))) return;
    return this.act(`stop:${service.name}`, { action: 'stop', service: service.name, confirm: command ?? undefined });
  }

  /**
   * Reload a service whose code or setting moved on: stop it and start it again through the existing paths. Nothing
   * reloads by itself — the row's marker says it is needed and the user presses.
   */
  async reload(service: LocalEnvService): Promise<void> {
    await this.act(`stop:${service.name}`, { action: 'stop', service: service.name, confirm: service.stopCommand ?? undefined });
    await this.act(`start:${service.name}`, { action: 'start', service: service.name, confirm: service.startCommand ?? undefined });
  }

  /** Link or unlink by the link's state; `action` forces one (picking a target writes its value whatever was read). */
  toggle(link: LocalEnvLink, action: 'link' | 'unlink' = link.status === 'linked' ? 'unlink' : 'link'): void {
    if (typeof link.id !== 'number') return;
    void this.act(`link:${link.id}`, { action, link: link.id, from: link.from, to: link.to }, (restart) => {
      if (restart) store.toast('info', `${action === 'link' ? 'Linked' : 'Unlinked'} ${link.from} → ${link.to}: restart ${restart} so it reads the new setting.`);
    });
  }

  clusterContexts(link: LocalEnvLink) {
    return clusterLink(this.#scopeId, this.#clusterChange(), link, { action: 'contexts' });
  }

  reviewCluster(link: LocalEnvLink, context: string) {
    return clusterLink(this.#scopeId, this.#clusterChange(), link, { action: 'review', context });
  }

  async approveCluster(link: LocalEnvLink, confirmation: string): Promise<void> {
    const change = this.#clusterChange();
    const scope = this.#scopeId;
    await clusterLink(scope, change, link, { action: 'approve', confirmation });
    if (change === this.#change && scope === this.#scopeId) {
      delete this.clusterResults[clusterKey(link)];
      await this.load();
    }
  }

  #clusterChange(): string {
    if (!this.#change) throw new Error('Reload the environment before changing a cluster link.');
    return this.#change;
  }

  async actCluster(links: LocalEnvLink[], action: 'link' | 'unlink' | 'read'): Promise<void> {
    const change = this.#change;
    const scope = this.#scopeId;
    if (!change || this.busy) return;
    try {
      for (const link of links) {
        const approval = link.cluster?.approval;
        if (!approval || link.cluster?.blocked || change !== this.#change || scope !== this.#scopeId) continue;
        this.busy = `cluster:${link.id}`;
        try {
          const result = await clusterLink(scope, change, link, { action, approval });
          if (change === this.#change && scope === this.#scopeId) this.clusterResults[clusterKey(link)] = result;
        } catch (failure) {
          if (change === this.#change && scope === this.#scopeId) this.clusterResults[clusterKey(link)] = {
            outcome: 'unresolved', config: 'unknown', rollout: 'unknown', at: new Date().toISOString(),
            message: `No result was received. Read the cluster before trying again. ${message(failure)}`,
          };
        }
      }
      if (change === this.#change && scope === this.#scopeId) await this.load();
    } finally {
      this.busy = null;
    }
  }

  async #openDoc(title: string, subtitle: string | null, markdown: boolean, read: () => Promise<{ text: string; etag?: string }>): Promise<void> {
    this.doc = { title, subtitle, text: '', markdown, loading: true, error: null };
    try {
      const result = await read();
      if (this.doc?.title === title) this.doc = { ...this.doc, text: result.text, etag: result.etag, loading: false };
    } catch (failure) {
      if (this.doc?.title === title) this.doc = { ...this.doc, loading: false, error: message(failure) };
    }

  }

  openRunbook(): void {
    const change = this.#change;
    if (change) {
      void this.#openDoc('RUNBOOK.md', change, true, () => fetchRunbook(this.#scopeId, change)).then(() => { if (this.doc?.title === 'RUNBOOK.md') this.doc = { ...this.doc, runbook: true }; });
    }
  }

  /** Whether this repo already has a runbook for this environment. */
  hasRunbook(repo: string, env: RunbookEnv): boolean {
    const list = env === 'k8s' ? this.env?.k8sRunbooks : this.env?.runbooks;
    return !!list?.includes(runbookSlug(repo));
  }

  /**
   * One repo's runbook of one environment: its own file, or an empty template whose first save creates it.
   * The same for Local env and K8s env.
   */
  openRepoRunbook(repo: string, worktree: string | null, env: RunbookEnv): void {
    const change = this.#change;
    if (!change) return;
    const title = `${ENV_LABEL[env]} runbook · ${repo}`;
    const meta = { runbook: true, repo, worktree, runbookEnv: env };
    if (!this.hasRunbook(repo, env)) {
      this.doc = { title, subtitle: change, text: `# ${repo}\n\n${env === 'k8s' ? '## Deployment\n\n## Check\n\n## Link\n' : '## Start\n\n## Stop\n\n## Link\n'}`, markdown: true, loading: false, error: null, etag: '', source: 'new', ...meta };
      return;
    }
    void this.#openDoc(title, change, true, () => fetchRepoRunbook(this.#scopeId, change, repo, env)).then(() => { if (this.doc?.title === title) this.doc = { ...this.doc, source: 'repo', ...meta }; });
  }

  /** Reads env.json for the runbook overlay's env.json view (the change's env folder holds the one file). */
  loadManifest = async (): Promise<void> => {
    const change = this.#change;
    const doc = this.doc;
    if (!change || !doc?.runbook) return;
    this.doc = { ...doc, manifest: { text: '', etag: '', loading: true, error: null } };
    try {
      const result = await fetchManifest(this.#scopeId, change);
      if (this.doc?.runbook) this.doc = { ...this.doc, manifest: { text: result.text, etag: result.etag, loading: false, error: null } };
    } catch (failure) {
      if (this.doc?.runbook) this.doc = { ...this.doc, manifest: { text: '', etag: '', loading: false, error: message(failure) } };
    }
  };

  /** Saves env.json from the runbook overlay; the env is read again so the Code rows follow the edit at once. */
  saveManifestDoc = async (text: string, etag: string, force: boolean): Promise<{ etag: string }> => {
    const change = this.#change;
    if (!change) throw new Error('No change is open');
    const result = await saveManifest(this.#scopeId, change, text, etag, force);
    if (this.doc?.manifest) this.doc = { ...this.doc, manifest: { ...this.doc.manifest, text, etag: result.etag, loading: false, error: null } };
    void this.load();
    return result;
  };

  /** Saves the runbook the overlay is editing. */
  saveRunbook = async (text: string, etag: string, force: boolean): Promise<{ etag: string }> => {
    const change = this.#change;
    const doc = this.doc;
    if (!change) throw new Error('No change is open');
    if (doc?.repo && doc.runbookEnv) {
      const result = await saveRepoRunbook(this.#scopeId, change, doc.repo, doc.runbookEnv, text, etag, force);
      if (this.doc?.repo === doc.repo && this.doc.runbookEnv === doc.runbookEnv) this.doc = { ...this.doc, source: 'repo' };
      void this.load();
      return result;
    }
    return saveRunbook(this.#scopeId, change, text, etag, force);
  };

  /** Loads the runbook again (after a save conflict), keeping the overlay open. */
  reloadRunbook = async (): Promise<void> => {
    const change = this.#change;
    const doc = this.doc;
    if (!change || !doc?.runbook) return;
    const result = doc.repo && doc.runbookEnv ? await fetchRepoRunbook(this.#scopeId, change, doc.repo, doc.runbookEnv) : await fetchRunbook(this.#scopeId, change);
    if (this.doc?.runbook) this.doc = { ...this.doc, text: result.text, etag: result.etag, source: doc.source === 'new' ? 'repo' : doc.source };
  };

  /** "Regenerate with AI" in the overlay: the same draft as the sparkle, with what is on disk in the prompt. */
  regenerateRunbook(): void {
    const doc = this.doc;
    if (!doc?.repo || !doc.runbookEnv) return;
    const current = doc.source === 'new' ? '' : doc.text;
    this.doc = null;
    this.draftRunbook(doc.repo, doc.worktree ?? null, doc.runbookEnv, current);
  }

  /**
   * "Generate with AI": a new session's composer gets a prompt to write this repo's runbook of one environment, for
   * the user to edit and send (nothing starts by itself). The K8s one asks for the Kubernetes MCP, which only a
   * session that asks for it gets.
   */
  draftRunbook(repo: string, worktree: string | null, env: RunbookEnv, current = ''): void {
    const status = this.env;
    if (!status) return;
    draftRunbookSession({ scopeId: this.#scopeId, change: this.#change, status, repo, worktree, env, current });
  }

  /**
   * "Regenerate with AI" on a link row: a new session of this change whose composer holds a prompt to record the link
   * in env.json, for the user to edit and send (nothing starts by itself, and nothing changes in the cluster). The
   * K8s one asks for the Kubernetes MCP, which only a session that asks for it gets.
   */
  draftLink(link: LocalEnvLink): void {
    const status = this.env;
    if (!status) return;
    const cluster = link.type === 'configmap';
    const prompt = regenerateLinkPrompt({
      change: this.#change ?? status.change,
      link,
      envDir: status.dir,
      services: status.services.map((service) => service.name),
    });
    store.newSessionIn(this.#scopeId, this.#change ? { change: this.#change, stage: cluster ? 'K8s env' : 'Local env', subject: linkSubject(link.from, link.to) } : null, cluster ? [KUBERNETES_MCP] : null);
    applyGeneratorPicks();
    store.prefillComposer(null, prompt);
  }

  openLog(service: LocalEnvService): void {
    const change = this.#change;
    if (change) void this.#openDoc(`${service.name} log`, change, false, () => fetchServiceLog(this.#scopeId, change, service.name));
  }
}

/** GitHub is asked through gh: less often than the local files. */
const PR_POLL_MS = 60_000;

export class ChangePrs {
  prs = $state<ChangePrComments | null>(null);
  error = $state<string | null>(null);
  busy = $state<string | null>(null);
  #scopeId = $state('');
  #change: string | null = null;

  /** The workspace these pull requests belong to; empty until attached. */
  get scopeId(): string {
    return this.#scopeId;
  }

  attach(scopeId: string, change: string): () => void {
    this.#scopeId = scopeId;
    this.#change = change;
    this.prs = lastSeen<ChangePrComments>(`prs\n${scopeId}\n${change}`);
    this.error = null;
    void this.load();
    const rest = keepFresh(PR_POLL_MS, () => this.load());
    return () => {
      if (this.#change === change) this.#change = null;
      rest();
    };
  }

  async load(): Promise<void> {
    const change = this.#change;
    if (!change) return;
    try {
      const next = await fetchPrComments(this.#scopeId, change);
      if (change !== this.#change) return;
      this.prs = remember(`prs\n${this.#scopeId}\n${change}`, next);
      this.error = null;
    } catch (failure) {
      if (change === this.#change) this.error = message(failure);
    }
  }

  /** Lines of a file in one pull request's checkout (the code around a comment). */
  code(name: string, file: string, from: number, to: number): Promise<PrCodeWindow> {
    if (!this.#change) return Promise.reject(new Error('No change is open'));
    return fetchPrCode(this.#scopeId, this.#change, name, file, from, to);
  }

  /** Marks one review comment addressed, or clears the mark; true once the comments have been read again. */
  async markAddressed(entry: ChangePrCommentsEntry, item: PrCommentItem, status: AddressedStatus | null): Promise<boolean> {
    const change = this.#change;
    if (!change || !entry.dir) return false;
    try {
      await markPrCommentAddressed(this.#scopeId, `dir:${entry.dir}`, item, status);
      await this.load();
      return true;
    } catch (failure) {
      store.toast('error', message(failure));
      return false;
    }
  }

  /** The read-only `pr-comment-triage` session of one pull request (the picked comments, else the open ones), tagged with the change. True once it started. */
  async triage(entry: ChangePrCommentsEntry, ids?: string[]): Promise<boolean> {
    const change = this.#change;
    if (this.busy || !change) return false;
    this.busy = entry.name;
    try {
      const since = store.navEpoch;
      const session = await triagePrComments(this.#scopeId, change, entry.name, ids);
      store.upsertSession(session);
      await store.openSession(this.#scopeId, session.id, 'expand', since);
      return true;
    } catch (failure) {
      store.toast('error', message(failure));
      return false;
    } finally {
      this.busy = null;
    }
  }
}
