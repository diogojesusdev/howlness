import { createHash } from 'node:crypto';
import type { FeatureLinkTarget } from '@howlness/protocol';
import { exec, type ExecResult } from '../../exec.js';
import { findBinary } from '../../cli-tools-detect.js';

type Json = Record<string, unknown>;
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const list = (value: unknown): Json[] => Array.isArray(value) ? value.map(object) : [];
const production = /(?:^|[\/:._-])prod(?:uction)?(?:\d*|$)(?=$|[\/:._-])|prod(?:uction)?$/i;
const nonProduction = /(?:^|[\/:._-])(?:dev(?:elopment)?|feature|ft|test|qa|staging|sandbox|local|minikube|kind|docker-desktop)(?=$|[\/:._-])/i;
export const contextName = /^[a-z0-9][a-z0-9_.:/@-]{0,199}$/i;
export const isProduction = (name: string): boolean => production.test(name);

export class KubeRefusal extends Error {}
export class KubeDrift extends KubeRefusal {}
export class KubeWriteRejected extends KubeRefusal {}

export interface Version {
  uid: string;
  revision: string;
}

export interface Config extends Version {
  value: string;
}

export interface Deployment extends Version {
  generation: number;
  observed: number;
  ready: boolean;
  operation: string | null;
  failure: string | null;
  annotations: boolean;
  deadlineSeconds: number;
}

export interface FeatureKube {
  identity(target: FeatureLinkTarget): Promise<{ fingerprint: string; apiServer: string }>;
  authorize(target: FeatureLinkTarget): Promise<void>;
  config(target: FeatureLinkTarget): Promise<Config>;
  deployment(target: FeatureLinkTarget): Promise<Deployment>;
  setValue(target: FeatureLinkTarget, previous: Config, value: string): Promise<Config>;
  restart(target: FeatureLinkTarget, previous: Deployment, operation: string): Promise<Deployment>;
}

type Run = (args: string[]) => Promise<ExecResult>;
const runKubectl: Run = (args) => {
  // Do not run a .cmd/.bat shim through a shell, even on Windows.
  const binary = findBinary(process.platform === 'win32' ? 'kubectl.exe' : 'kubectl');
  if (!binary) throw new KubeRefusal('kubectl is not installed or not on PATH.');
  return exec(binary, args, { timeoutMs: 15_000 });
};

const marker = 'howlness.dev/feature-link-operation';
const pointer = (key: string) => key.replaceAll('~', '~0').replaceAll('/', '~1');
const test = (path: string, value: string) => ({ op: 'test', path, value });
const versionTests = (v: Version) => [test('/metadata/uid', v.uid), test('/metadata/resourceVersion', v.revision)];

function metadata(raw: Json, target: FeatureLinkTarget, name: string): Version {
  const { uid, resourceVersion, namespace, name: found, deletionTimestamp } = object(raw.metadata);
  if (namespace !== target.namespace || name !== found || typeof uid !== 'string' || !uid || typeof resourceVersion !== 'string' || !resourceVersion || deletionTimestamp) {
    throw new KubeDrift('The resource identity no longer matches the confirmed feature target.');
  }
  return { uid, revision: resourceVersion };
}

function configOf(raw: Json, target: FeatureLinkTarget): Config {
  const version = metadata(raw, target, target.configmap);
  const value = object(raw.data)[target.key];
  if (typeof value !== 'string') throw new KubeDrift('The confirmed ConfigMap no longer contains that key.');
  return { ...version, value };
}

/** Only unconditional env references count. A later envFrom or an explicit env can override an envFrom value. */
function readsSetting(pod: Json, target: FeatureLinkTarget): boolean {
  return list(pod.containers).some((container) => {
    const env = list(container.env);
    for (const item of env) {
      const ref = object(object(item.valueFrom).configMapKeyRef);
      if (ref.name === target.configmap && ref.key === target.key && typeof item.name === 'string'
        && env.filter((other) => other.name === item.name).length === 1) return true;
    }
    const sources = list(container.envFrom);
    return sources.some((source, i) => {
      if (object(source.configMapRef).name !== target.configmap) return false;
      const name = `${source.prefix ?? ''}${target.key}`;
      return /^[a-z_][a-z0-9_]*$/i.test(name) && !env.some((item) => item.name === name)
        && !sources.slice(i + 1).some((later) => name.startsWith(typeof later.prefix === 'string' ? later.prefix : ''));
    });
  });
}

function deploymentOf(raw: Json, target: FeatureLinkTarget): Deployment {
  const version = metadata(raw, target, target.deployment);
  const spec = object(raw.spec);
  const template = object(spec.template);
  const annotations = object(template.metadata).annotations;
  const operation = object(annotations)[marker];
  const generation = object(raw.metadata).generation;
  const replicas = spec.replicas ?? 1;
  if (typeof generation !== 'number' || typeof replicas !== 'number' || replicas < 1 || spec.paused === true) {
    throw new KubeDrift('The deployment must be active and have at least one replica.');
  }
  if (!readsSetting(object(template.spec), target)) {
    throw new KubeDrift('The deployment does not unambiguously read the confirmed ConfigMap key into a container.');
  }
  const status = object(raw.status);
  const observed = typeof status.observedGeneration === 'number' ? status.observedGeneration : 0;
  const failed = list(status.conditions).find((c) => c.type === 'Progressing' && c.status === 'False' && c.reason === 'ProgressDeadlineExceeded');
  return {
    ...version, generation, observed, operation: typeof operation === 'string' ? operation : null,
    annotations: !!annotations && typeof annotations === 'object',
    deadlineSeconds: typeof spec.progressDeadlineSeconds === 'number' ? spec.progressDeadlineSeconds : 600,
    ready: observed === generation && status.replicas === replicas && status.updatedReplicas === replicas
      && status.readyReplicas === replicas && status.availableReplicas === replicas && !failed,
    failure: failed ? String(failed.lastUpdateTime ?? 'ProgressDeadlineExceeded') : null,
  };
}

export function featureKube(run: Run = runKubectl): FeatureKube {
  const call = (t: FeatureLinkTarget, args: string[]) =>
    run(['--context', t.context, '--namespace', t.namespace, '--request-timeout=10s', ...args]);
  const json = async (t: FeatureLinkTarget, args: string[], patch = false): Promise<Json> => {
    const result = await call(t, [...args, '-o', 'json']);
    if (result.killed) throw new Error('Kubernetes did not answer before the request timed out.');
    if (result.code !== 0) {
      if (patch && /(?:forbidden|unauthorized|test(?: operation)?.*failed|conflict|modified|not apply|\bnotfound\b)/i.test(result.stderr)) {
        throw new KubeWriteRejected('Kubernetes refused the conditional write. Read the target again before retrying.');
      }
      if (/forbidden|unauthorized/i.test(result.stderr)) throw new KubeRefusal('Kubernetes denied access to the confirmed feature target.');
      if (/\bnotfound\b|not found|error loading config|context .* does not exist/i.test(result.stderr)) {
        throw new KubeDrift('The Kubernetes target changed since it was checked.');
      }
      throw new Error('Kubernetes did not confirm the request. Check the cluster connection and login.');
    }
    return object(JSON.parse(result.stdout));
  };
  const patch = (t: FeatureLinkTarget, resource: string, name: string, ops: unknown[]) =>
    json(t, ['patch', resource, name, '--type=json', '-p', JSON.stringify(ops)], true);
  return {
    async identity(t) {
      const config = await json(t, ['config', 'view', '--minify']);
      const entry = list(config.contexts).find((c) => c.name === t.context);
      const context = object(entry?.context);
      const cluster = list(config.clusters).find((c) => c.name === context.cluster);
      const server = object(cluster?.cluster);
      const endpoint = typeof server.server === 'string' && URL.canParse(server.server) ? new URL(server.server) : null;
      if (!entry || typeof cluster?.name !== 'string' || typeof context.user !== 'string' || !context.user
        || isProduction(t.context) || isProduction(cluster.name) || isProduction(t.namespace)
        || endpoint?.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
        || server['insecure-skip-tls-verify'] === true || isProduction(endpoint.hostname)
        || (!nonProduction.test(t.context) && !nonProduction.test(cluster.name) && !nonProduction.test(endpoint.hostname))) {
        throw new KubeDrift('The context does not identify a supported non-production cluster.');
      }
      return {
        apiServer: endpoint.href,
        fingerprint: createHash('sha256').update(JSON.stringify([t.context, context.user, cluster.name, server])).digest('hex'),
      };
    },
    async authorize(t) {
      const resources = [`configmaps/${t.configmap}`, `deployments.apps/${t.deployment}`];
      const access = await Promise.all(resources.flatMap((resource) => ['get', 'patch'].map((verb) =>
        call(t, ['auth', 'can-i', verb, resource]))));
      if (access.some((result) => result.code !== 0 || result.killed || result.stdout.trim() !== 'yes')) {
        throw new KubeRefusal('Kubernetes did not grant read and patch access to both named resources.');
      }
    },
    async config(t) {
      return configOf(await json(t, ['get', 'configmap', t.configmap]), t);
    },
    async deployment(t) {
      return deploymentOf(await json(t, ['get', 'deployment', t.deployment]), t);
    },
    async setValue(t, previous, value) {
      const key = `/data/${pointer(t.key)}`;
      return configOf(await patch(t, 'configmap', t.configmap, [...versionTests(previous), test(key, previous.value), { op: 'replace', path: key, value }]), t);
    },
    async restart(t, previous, operation) {
      const annotations = '/spec/template/metadata/annotations';
      return deploymentOf(await patch(t, 'deployment', t.deployment, [
        ...versionTests(previous),
        previous.annotations
          ? { op: 'add', path: `${annotations}/${pointer(marker)}`, value: operation }
          : { op: 'add', path: annotations, value: { [marker]: operation } },
      ]), t);
    },
  };
}
