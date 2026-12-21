import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import type { FeatureLinkResult, FeatureLinkReview, FeatureLinkTarget, LocalEnvLink, Settings } from '@howlness/protocol';
import { cliToolDef, cliToolMode } from '../../cli-tools.js';
import { detectTool } from '../../cli-tools-detect.js';
import { HttpError } from '../../server.js';
import { paths } from '../../paths.js';
import { readJson, writeJson } from '../../store.js';
import type { ManifestLink } from '../../env/localenv.js';
import { contextName, featureKube, isProduction, KubeDrift, KubeRefusal, KubeWriteRejected, type Config, type Deployment, type FeatureKube } from './feature-kube.js';

const DNS_NAME = /^(?=.{1,253}$)[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const SETTING = /^[a-zA-Z0-9._-]{1,253}$/;
const CHECK_INTERVAL = 2_000;
const MAX_WAIT_MS = 12 * 60_000;
const REVIEW_MS = 120_000;

type Target = Omit<FeatureLinkTarget, 'context'>;
interface Candidate {
  pair: string;
  fingerprint: string;
  context: string;
  target: Target;
}

interface Approval {
  id: string;
  fingerprint: string;
  target: FeatureLinkTarget;
  identity: string;
  configUid: string;
  deploymentUid: string;
  invalid?: boolean;
  result: FeatureLinkResult;
  /** When the link was last set (or found already linked): what the deploy rule compares pushed work against. */
  linkedAt?: string;
}

export interface ClusterLinkSource {
  scopeId: string;
  change: string;
  branch: string | null;
  read: () => Promise<ManifestLink | null>;
}

const digest = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const pairOf = (link: Pick<ManifestLink, 'from' | 'to'>) => digest([link.from, link.to]);
const message = (error: unknown) => error instanceof KubeRefusal || error instanceof HttpError
  ? error.message : 'Kubernetes did not confirm the result. Check the cluster before trying again.';

function endpoint(value: string): boolean {
  if (!/^[^\s]{1,500}$/.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function candidate(change: string, branch: string | null, link: ManifestLink | null): Candidate {
  if (!link || link.type !== 'configmap') throw new KubeDrift('The link changed. Reload the environment.');
  const { namespace, configmap, key, value, unlinkValue, context } = link;
  const deployment = /^(?:deploy|deployment|deployments)\/(.+)$/.exec(link.restart)?.[1] ?? '';
  // A change named after its Jira key (`KEY-123`) matches a feature deployment named `...-ft-123`.
  const feature = /^[a-z][a-z0-9]*-(\d+)$/i.exec(change);
  const markers = [change, branch?.split('/').at(-1), feature && `ft-${feature[1]}`]
    .filter((name): name is string => !!name).map((name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
  const featureNamed = (name: string) => markers.some((part) => part.length > 2 && `-${name.replaceAll('.', '-')}-`.includes(`-${part}-`));
  if (!DNS_NAME.test(namespace) || isProduction(namespace) || !DNS_NAME.test(configmap) || !DNS_NAME.test(deployment)
    || !featureNamed(configmap) || !featureNamed(deployment)) {
    throw new KubeDrift('Setup must name a feature ConfigMap and its consuming deployment in a non-production namespace.');
  }
  if (!SETTING.test(key) || !endpoint(value) || !endpoint(unlinkValue) || value === unlinkValue) {
    throw new KubeDrift('Setup must record the exact setting and two different, non-secret endpoint values.');
  }
  if (context && (!contextName.test(context) || isProduction(context))) throw new KubeDrift('Setup names an unsupported Kubernetes context.');
  const target = { namespace, configmap, key, deployment, value, unlinkValue };
  return { pair: pairOf(link), fingerprint: digest([change, branch, link.from, link.to, context, target]), context, target };
}

const configState = (target: FeatureLinkTarget, config: Config): FeatureLinkResult['config'] =>
  config.value === target.value ? 'linked' : config.value === target.unlinkValue ? 'unlinked' : 'unknown';
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function matches(approval: Approval, next: Candidate): boolean {
  if (approval.fingerprint !== next.fingerprint || !approval.target) return false;
  const { context, ...target } = approval.target;
  return typeof context === 'string' && contextName.test(context) && !isProduction(context) && (!next.context || context === next.context)
    && digest(target) === digest(next.target);
}

export class ClusterLinks {
  #kube: FeatureKube;
  #dir: () => string;
  #settings: () => Settings['cliTools'];
  #allowed: () => Promise<string[]>;
  #now: () => number;
  #wait: (ms: number) => Promise<void>;
  #reviews = new Map<string, { approval: Approval; expires: number }>();
  #busy = new Set<string>();

  constructor(options: {
    settings: () => Settings['cliTools'];
    dir?: () => string;
    kube?: FeatureKube;
    allowed?: () => Promise<string[]>;
    now?: () => number;
    wait?: (ms: number) => Promise<void>;
  }) {
    this.#settings = options.settings;
    this.#dir = options.dir ?? (() => path.join(paths.root(), 'openspec', 'feature-link-approvals'));
    this.#kube = options.kube ?? featureKube();
    this.#now = options.now ?? Date.now;
    this.#wait = options.wait ?? wait;
    this.#allowed = options.allowed ?? (async () => (await detectTool(cliToolDef('kubectl')!, this.#settings())).allowed ?? []);
  }

  #file(scope: string, change: string): string {
    return path.join(this.#dir(), `${digest([scope, change])}.json`);
  }

  #load(scope: string, change: string): Record<string, Approval> {
    const data = readJson<Record<string, Approval> | null>(this.#file(scope, change), null);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  }

  #save(source: Pick<ClusterLinkSource, 'scopeId' | 'change'>, pair: string, approval: Approval | null): void {
    const data = this.#load(source.scopeId, source.change);
    if (approval) data[pair] = approval;
    else delete data[pair];
    writeJson(this.#file(source.scopeId, source.change), data);
  }

  #blocked(scope: string): string | null {
    return cliToolMode(this.#settings(), 'kubectl', scope) === 'read-write' ? null : 'Set kubectl to read/write in this workspace’s Capabilities.';
  }

  async #access(scope: string, context?: string): Promise<string[]> {
    const blocked = this.#blocked(scope);
    if (blocked) throw new KubeRefusal(blocked);
    const allowed = (await this.#allowed()).filter((name) => contextName.test(name) && !isProduction(name));
    if (context && !allowed.includes(context)) throw new KubeRefusal('The confirmed context is not allowed in kubectl settings.');
    return allowed;
  }

  #result(outcome: FeatureLinkResult['outcome'], text: string, config: FeatureLinkResult['config'] = 'unknown', rollout: FeatureLinkResult['rollout'] = 'not-started'): FeatureLinkResult {
    return { outcome, message: text, config, rollout, at: new Date(this.#now()).toISOString() };
  }

  /** Approval is never read from the environment manifest. Removed and rebound links lose their old approvals. */
  attach(scope: string, change: string, branch: string | null, rows: LocalEnvLink[], links: ManifestLink[], archived: boolean): void {
    const approvals = this.#load(scope, change);
    const kept = new Set<string>();
    for (const row of rows) {
      if (row.type !== 'configmap' || typeof row.id !== 'number') continue;
      row.cluster = { approval: null, blocked: archived ? 'The change is archived.' : this.#blocked(scope), result: null };
      try {
        const next = candidate(change, branch, links[row.id] ?? null);
        if (next.pair !== pairOf(row)) continue;
        const approved = approvals[next.pair];
        if (!archived && approved && matches(approved, next)) {
          kept.add(next.pair);
          row.cluster.approval = approved.invalid ? null : approved.id;
          row.cluster.target = approved.target;
          row.cluster.result = approved.result;
          row.status = approved.result.config;
          row.checkedAt = approved.result.at;
          row.detail = `Last app check: ${approved.result.message} (${approved.result.at})`;
        }
      } catch (error) {
        if (!(error instanceof KubeDrift)) throw error;
        row.cluster.blocked ??= error.message;
      }
    }
    const invalid = Object.keys(approvals).filter((pair) => !kept.has(pair));
    if (invalid.length) {
      for (const pair of invalid) delete approvals[pair];
      writeJson(this.#file(scope, change), approvals);
    }
  }

  async contexts(source: ClusterLinkSource): Promise<string[]> {
    const next = candidate(source.change, source.branch, await source.read());
    return (await this.#access(source.scopeId)).filter((name) => !next.context || next.context === name);
  }

  async review(source: ClusterLinkSource, context: string): Promise<FeatureLinkReview> {
    const next = candidate(source.change, source.branch, await source.read());
    if (!contextName.test(context) || (next.context && next.context !== context)) throw new KubeRefusal('Select the exact context recorded for this link.');
    await this.#access(source.scopeId, context);
    const target = { context, ...next.target };
    const { fingerprint: identity, apiServer } = await this.#kube.identity(target);
    await this.#kube.authorize(target);
    const [config, deployment] = await Promise.all([this.#kube.config(target), this.#kube.deployment(target)]);
    const state = configState(target, config);
    if (state === 'unknown') throw new KubeDrift('The ConfigMap contains neither proposed value. Nothing was changed.');
    const id = randomUUID();
    const approval: Approval = {
      id, fingerprint: next.fingerprint, target, identity, configUid: config.uid, deploymentUid: deployment.uid,
      result: this.#result('approved', 'Target approved. ConfigMap value checked; runtime routing not checked.', state),
    };
    for (const [key, review] of this.#reviews) if (review.expires <= this.#now()) this.#reviews.delete(key);
    this.#reviews.set(this.#reviewKey(source, next), { approval, expires: this.#now() + REVIEW_MS });
    return { confirmation: id, target, apiServer };
  }

  #reviewKey(source: ClusterLinkSource, next: Candidate): string {
    return digest([source.scopeId, source.change, next.pair]);
  }

  async approve(source: ClusterLinkSource, confirmation: string): Promise<FeatureLinkResult> {
    const next = candidate(source.change, source.branch, await source.read());
    const key = this.#reviewKey(source, next);
    const reviewed = this.#reviews.get(key);
    if (!reviewed || reviewed.approval.id !== confirmation || reviewed.approval.fingerprint !== next.fingerprint || reviewed.expires <= this.#now()) {
      throw new KubeRefusal('The review changed or expired. Review the exact target again.');
    }
    this.#reviews.delete(key);
    const approved = reviewed.approval;
    await this.#access(source.scopeId, approved.target.context);
    const { config } = await this.#fresh(approved);
    if (configState(approved.target, config) === 'unknown') throw new KubeDrift('The ConfigMap value changed. Review the target again.');
    await this.#unchanged(source, approved);
    approved.result = this.#result('approved', 'Target approved. ConfigMap value checked; runtime routing not checked.', configState(approved.target, config));
    this.#save(source, next.pair, approved);
    return approved.result;
  }

  async #unchanged(source: ClusterLinkSource, approved: Approval): Promise<Candidate> {
    const current = candidate(source.change, source.branch, await source.read());
    if (!matches(approved, current)) {
      throw new KubeDrift('The link definition changed. Review the new target before applying it.');
    }
    return current;
  }

  async #identity(approved: Approval): Promise<void> {
    if ((await this.#kube.identity(approved.target)).fingerprint !== approved.identity) throw new KubeDrift('The context was rebound. Review the target again.');
  }

  async #fresh(approved: Approval): Promise<{ config: Config; deployment: Deployment }> {
    const t = approved.target;
    await this.#identity(approved);
    const [config, deployment] = await Promise.all([this.#kube.config(t), this.#kube.deployment(t)]);
    if (config.uid !== approved.configUid || deployment.uid !== approved.deploymentUid) {
      throw new KubeDrift('A confirmed resource was replaced. Review the target again.');
    }
    return { config, deployment };
  }

  async #beforeWrite(source: ClusterLinkSource, approved: Approval): Promise<void> {
    await this.#access(source.scopeId, approved.target.context);
    await this.#identity(approved);
    const current = await this.#unchanged(source, approved);
    const last = this.#load(source.scopeId, source.change)[current.pair];
    if (last?.invalid || last?.id !== approved.id) throw new KubeDrift('This approval was withdrawn or replaced.');
    const blocked = this.#blocked(source.scopeId);
    if (blocked) throw new KubeRefusal(blocked);
  }

  /** When the change's last cluster link was set (or found already linked), ms; null when none was ever set here. */
  lastLinkedAt(scopeId: string, change: string): number | null {
    let at = 0;
    for (const approval of Object.values(this.#load(scopeId, change))) {
      const own = approval.linkedAt ? Date.parse(approval.linkedAt) || 0 : approval.result.config === 'linked' ? Date.parse(approval.result.at) || 0 : 0;
      at = Math.max(at, own);
    }
    return at || null;
  }

  async act(source: ClusterLinkSource, id: string, action: 'link' | 'unlink' | 'read'): Promise<FeatureLinkResult> {
    let next: Candidate;
    try {
      next = candidate(source.change, source.branch, await source.read());
    } catch (error) {
      return this.#result('refused', message(error));
    }
    const approved = this.#load(source.scopeId, source.change)[next.pair];
    if (!approved || approved.invalid || approved.id !== id) return this.#result('refused', 'This target needs operator approval. Nothing was changed.');
    if (!matches(approved, next)) {
      this.#save(source, next.pair, null);
      return this.#result('refused', 'The target changed. Review it again. Nothing was changed.');
    }
    const { target } = approved;
    const lock = digest([approved.identity, target.namespace, target.configmap, target.key]);
    if (this.#busy.has(lock)) return this.#result('refused', 'A cluster action for this setting is already running.');
    this.#busy.add(lock);
    let result: FeatureLinkResult;
    let startedWrite = false;
    try {
      await this.#access(source.scopeId, target.context);
      if (action !== 'read') await this.#kube.authorize(target);
      const { config, deployment } = await this.#fresh(approved);
      const current = configState(target, config);
      if (current === 'unknown') throw new KubeDrift('The ConfigMap contains neither approved value.');
      const value = action === 'link' ? target.value : target.unlinkValue;
      if (action === 'read' || config.value === value) {
        // What a recorded verification referred to is the deployment of that moment: once it has restarted, the row must
        // say so instead of claiming the rollout it verified still holds.
        const verified = approved.result.verified;
        const moved = verified && (verified.uid !== deployment.uid || verified.generation !== deployment.generation);
        result = moved
          ? {
            ...this.#result('verified', `Rollout verified at ${approved.result.at}; the deployment has restarted since `
              + `(generation ${verified.generation} → ${deployment.generation}). The ConfigMap value is unchanged.`, current, deployment.ready ? 'ready' : 'unknown'),
            verified,
            stale: true,
          }
          : {
            ...this.#result('no-op', `${action === 'read' ? 'ConfigMap checked.' : 'The ConfigMap already has the requested value; nothing was changed.'} Runtime routing was not checked.`,
              current, deployment.ready ? 'ready' : 'unknown'),
            // A read never erases what an earlier verification recorded: that record is what makes a later drift visible.
            ...(verified ? { verified } : {}),
          };
      } else {
        if (!deployment.ready) throw new KubeRefusal('The deployment does not have a ready baseline. Wait for its rollout before changing this setting.');
        const latest = await this.#kube.deployment(target);
        if (latest.uid !== deployment.uid || latest.revision !== deployment.revision) throw new KubeRefusal('The deployment changed before the write.');
        await this.#beforeWrite(source, approved);
        startedWrite = true;
        const applied = await this.#kube.setValue(target, config, value);
        result = await this.#roll(source, approved, deployment, config, applied, value);
      }
      if (this.#load(source.scopeId, source.change)[next.pair]?.id === id) {
        const linkedAt = action === 'link' && result.config === 'linked' ? result.at : approved.linkedAt;
        this.#save(source, next.pair, { ...approved, id: randomUUID(), result, ...(linkedAt ? { linkedAt } : {}) });
      }
      return result;
    } catch (error) {
      const uncertain = startedWrite && !(error instanceof KubeWriteRejected);
      result = this.#result(uncertain ? 'unresolved' : 'refused', `${message(error)}${uncertain ? '' : ' Nothing was changed.'}`, 'unknown', uncertain ? 'unknown' : 'not-started');
      if (this.#load(source.scopeId, source.change)[next.pair]?.id === id) {
        this.#save(source, next.pair, { ...approved, id: randomUUID(), result, invalid: error instanceof KubeDrift });
      }
      return result;
    } finally {
      this.#busy.delete(lock);
    }
  }

  async #roll(source: ClusterLinkSource, approved: Approval, previous: Deployment, prior: Config, applied: Config, value: string): Promise<FeatureLinkResult> {
    const t = approved.target;
    let state: FeatureLinkResult['config'] = 'unknown';
    let phase = 'The config write was sent';
    let rollout: FeatureLinkResult['rollout'] = 'unknown';
    try {
      if (applied.uid !== prior.uid || applied.value !== value || applied.revision === prior.revision) throw new KubeDrift('The change was not confirmed in the ConfigMap.');
      state = configState(t, applied);
      phase = 'Config updated; rollout not verified';
      await this.#beforeWrite(source, approved);
      const fresh = await this.#kube.config(t);
      if (fresh.uid !== applied.uid || fresh.revision !== applied.revision) throw new KubeDrift('The ConfigMap changed after the write.');
      const started = await this.#restart(t, previous);
      const forward = await this.#awaitRollout(approved, applied, started);
      if (forward.ready) {
        return {
          ...this.#result('verified', 'ConfigMap and matching deployment rollout verified. Runtime routing was not checked.', state, 'ready'),
          verified: { uid: forward.uid, generation: forward.generation },
        };
      }
      rollout = 'failed';
      phase = 'Rollout failed; rollback not confirmed';
      await this.#beforeWrite(source, approved);
      await this.#kube.authorize(t);
      const failed = await this.#checkOwnership(approved, applied, started);
      if (!failed.failure || failed.observed !== failed.generation) throw new KubeDrift('The confirmed failure is no longer current.');
      state = 'unknown';
      const restored = await this.#kube.setValue(t, applied, prior.value);
      if (restored.uid !== applied.uid || restored.value !== prior.value || restored.revision === applied.revision) {
        throw new KubeDrift('Restoring the original value was not confirmed.');
      }
      state = configState(t, restored);
      phase = 'Original config restored; rollback rollout not verified';
      rollout = 'unknown';
      await this.#beforeWrite(source, approved);
      const map = await this.#kube.config(t);
      if (map.uid !== restored.uid || map.revision !== restored.revision) throw new KubeDrift('The ConfigMap changed after the restore.');
      const reverting = await this.#restart(t, failed);
      const rollback = await this.#awaitRollout(approved, restored, reverting, failed.failure);
      if (!rollback.ready) {
        rollout = 'failed';
        throw new KubeRefusal('Kubernetes confirmed that the rollback rollout also failed.');
      }
      return {
        ...this.#result('rolled-back', 'Rollout failed; the prior ConfigMap value and rollback rollout were verified. Runtime routing was not checked.', state, 'ready'),
        verified: { uid: rollback.uid, generation: rollback.generation },
      };
    } catch (error) {
      if (error instanceof KubeDrift) approved.invalid = true;
      return this.#result('unresolved', `${phase}. ${message(error)} No further changes were attempted.`, error instanceof KubeDrift ? 'unknown' : state, rollout);
    }
  }

  async #restart(t: FeatureLinkTarget, previous: Deployment): Promise<Deployment> {
    const marker = randomUUID();
    const started = await this.#kube.restart(t, previous, marker);
    if (started.uid !== previous.uid || started.generation !== previous.generation + 1 || started.operation !== marker) {
      throw new KubeDrift('Kubernetes did not confirm ownership of the restarted rollout.');
    }
    return started;
  }

  async #checkOwnership(approved: Approval, applied: Config, started: Deployment): Promise<Deployment> {
    const live = await this.#fresh(approved);
    if (live.config.revision !== applied.revision || live.config.value !== applied.value
      || live.deployment.generation !== started.generation || live.deployment.operation !== started.operation) {
      throw new KubeDrift('A newer setting or rollout superseded this operation.');
    }
    return live.deployment;
  }

  async #awaitRollout(approved: Approval, applied: Config, started: Deployment, oldFailure: string | null = null): Promise<Deployment> {
    const end = this.#now() + Math.min(MAX_WAIT_MS, Math.max(60, started.deadlineSeconds + 30) * 1_000);
    while (this.#now() < end) {
      const deployment = await this.#checkOwnership(approved, applied, started);
      if (this.#now() >= end) break;
      if (deployment.ready || (deployment.observed === started.generation && deployment.failure && deployment.failure !== oldFailure)) return deployment;
      await this.#wait(CHECK_INTERVAL);
    }
    throw new KubeRefusal('Timed out waiting for the matching rollout. Its outcome is unknown.');
  }
}
