import type { LocalEnvLink, LocalEnvService } from '@howlness/protocol';
import { checkRules, CLUSTER_LINK, featureRules, manifestRules } from './feature-env.js';

/**
 * The prompts of the Feature env sessions the panel starts with one click
 * (port of MAI Workstation's `remoteEnv.js`: `clusterLinkStep`,
 * `linkServicesStep`, `refreshClusterStep`). The app never talks to the
 * cluster: the session does, with the Kubernetes MCP, and records what it
 * found in env.json, which the panel then shows. The click is the
 * confirmation of the exact change a prompt names, so each prompt names it.
 *
 * MAI knew the PBI's `ft-<id>`; here the deployment is found by the change's
 * id or the last part of its branch.
 */

export interface RemoteEnvContext {
  change: string;
  branch: string | null;
  envFolder: string;
}

/** A session's title and its prompt. */
export interface RemoteEnvStep {
  title: string;
  prompt: string;
}

/** The title prefix of these sessions: the panel tracks them apart from the Local env stage. */
export const FEATURE_ENV_TITLE = 'Feature env';

const one = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim();

type LinkRef = Pick<LocalEnvLink, 'from' | 'to' | 'key' | 'value' | 'unlinkValue' | 'configmap' | 'namespace' | 'type'> & { file?: string | null };

/** Sets a cluster link (`value`) or sets it back (`unlinkValue`), restarts what reads it and records the result. */
export function clusterLinkStep(context: RemoteEnvContext, link: LinkRef & { restart?: string }, action: 'link' | 'unlink'): RemoteEnvStep {
  const linking = action === 'link';
  const target = linking ? link.value : link.unlinkValue;
  const other = linking ? link.unlinkValue : link.value;
  const { envFolder } = context;
  return {
    title: `${FEATURE_ENV_TITLE}: ${linking ? 'link' : 'unlink'} ${link.from} ${linking ? 'to' : 'from'} ${link.to}`,
    prompt: [
      `${linking ? 'Link' : 'Unlink'} the feature-branch services ${one(link.from)} and ${one(link.to)} (change ${context.change}): in the cluster, set the key "${one(link.key)}" of the ConfigMap "${one(link.configmap)}" in the namespace "${one(link.namespace)}" to "${one(target)}"${other ? ` (the other value is "${one(other)}")` : ''}${link.restart ? `, then restart ${one(link.restart)} so it reads the new value` : ''}. This is the exact change I confirm by starting this session; do nothing else in the cluster.`,
      featureRules(context.change, context.branch),
      `Steps. 1) Read the ConfigMap and show the current value of that one key. If the namespace or the name does not look like a feature deployment, stop and change nothing. 2) ${linking && !link.unlinkValue ? 'Save the current value as "unlinkValue" of this link in env.json first, so it can be undone. ' : ''}Change only that key, keeping every other key as it is. 3) ${link.restart ? `Restart ${one(link.restart)} and wait until the rollout is ready. ` : 'Check that what reads the setting picks it up (restart it if it needs it). '}Then check that ${one(link.from)} answers. 4) In ${envFolder}/env.json, update this link (the one with from "${one(link.from)}", to "${one(link.to)}", configmap "${one(link.configmap)}", key "${one(link.key)}"): "state" ${linking ? '"linked"' : '"unlinked"'}, "current" the value now in the cluster, "checkedAt" the ISO date and time. ${manifestRules(envFolder)}`,
      'If a step fails, say so and leave the rest as it is (do not retry in a loop). Finish with what you changed, the value before and after, and whether the deployment is ready.',
    ].join('\n'),
  };
}

const describe = (service: Pick<LocalEnvService, 'name' | 'remote' | 'namespace' | 'deployment' | 'url' | 'port'>): string => (service.remote
  ? `${one(service.name)} (feature-branch service in the cluster${service.namespace ? `, namespace ${one(service.namespace)}` : ''}${service.deployment ? `, deployment ${one(service.deployment)}` : ''}, address ${one(service.url)})`
  : `${one(service.name)} (local service${service.port ? `, port ${service.port}` : ''}${service.url ? `, address ${one(service.url)}` : ''})`);

/**
 * Makes one service call another, whatever the two are (local or
 * feature-branch): finds the setting that holds the address, adds the link to
 * env.json when it is not there yet and applies it.
 */
export function linkServicesStep(
  context: RemoteEnvContext,
  from: Pick<LocalEnvService, 'name' | 'remote' | 'namespace' | 'deployment' | 'url' | 'port'>,
  to: Pick<LocalEnvService, 'name' | 'remote' | 'namespace' | 'deployment' | 'url' | 'port'>,
  links: LinkRef[] = [],
  note = '',
): RemoteEnvStep {
  const { envFolder } = context;
  const known = links.find((link) => link.from.toLowerCase() === from.name.toLowerCase() && link.to.toLowerCase() === to.name.toLowerCase());
  const how = from.remote
    ? to.remote
      ? `Both run in the cluster, so the link is a cluster setting: find the key of ${one(from.name)}'s ConfigMap that holds the address of ${one(to.name)} (read the ConfigMaps of its deployment, plain settings only), and describe it as ${CLUSTER_LINK}. Set it to the address of ${one(to.name)} (${one(to.url)}), save the value found before as "unlinkValue", restart the deployment that reads it, wait until it is ready and check that it answers. ${checkRules(envFolder)}`
      : `${one(from.name)} runs in the cluster and ${one(to.name)} runs on this machine: the cluster cannot reach localhost, so this needs a tunnel or a public address that this app does not set up. Change nothing, explain this in two sentences and stop.`
    : `${one(from.name)} runs on this machine, so the link is a file setting: find the setting that holds the address of ${one(to.name)} in ${one(from.name)}'s code (application properties or yml, .env, config), put the override in a git-ignored settings file (local-only ignore: \`git rev-parse --git-path info/exclude\`) or in ${envFolder}, never in a file git tracks, and describe it as {"from":"${one(from.name)}","to":"${one(to.name)}","setting":"<short description>","file":"<absolute path>","key":"<setting name>","value":"${to.remote ? one(to.url) : `http://localhost:${to.port || '<port>'}`}","unlinkValue":"<the value it has when not linked: the shared test or development address it uses now, or what it falls back to>"}. A link without an unlinkValue cannot be undone in the app, so always give one; if the setting has no value to go back to, make the code read an override from the settings file and fall back to its current address, and use that address as the unlinkValue. ${to.remote ? `${one(to.name)} is a feature-branch service, so this makes the local ${one(from.name)} call it. ` : ''}Write the value to the file, then tell me to restart ${one(from.name)} (restart it yourself only if its stop and start commands in env.json do it safely).`;
  return {
    title: `${FEATURE_ENV_TITLE}: link ${from.name} to ${to.name}`,
    prompt: [
      `Make ${describe(from)} call ${describe(to)} (change ${context.change}). The environment folder is ${envFolder}.${note ? ` My hint: ${one(note)}` : ''}`,
      known
        ? `env.json already has a link for this pair${known.type === 'configmap' ? ` (cluster setting: key "${one(known.key)}" of ConfigMap "${one(known.configmap)}")` : known.key ? ` (setting "${one(known.key)}" in ${one(known.file)})` : ''}: use it, and fix it if it is wrong.`
        : 'env.json has no link for this pair yet.',
      featureRules(context.change, context.branch),
      how,
      `Then record the link in ${envFolder}/env.json (add it to "links", or update it: for a cluster setting set "state" "linked", "current" and "checkedAt") so the panel shows it with its Link and Unlink buttons. ${manifestRules(envFolder)} If you cannot find the setting, say what you looked at and ask me instead of guessing. Finish with the setting changed, the value before and after, and what I must restart.`,
    ].join('\n'),
  };
}

/** Reads the cluster settings of the links and records their state (changes nothing in the cluster). */
export function refreshClusterStep(context: RemoteEnvContext, links: LinkRef[]): RemoteEnvStep {
  const { envFolder } = context;
  const list = links.map((link) => `- ${one(link.from)} → ${one(link.to)}: key "${one(link.key)}" of ConfigMap "${one(link.configmap)}" in "${one(link.namespace)}"; linked = "${one(link.value)}"${link.unlinkValue ? `, unlinked = "${one(link.unlinkValue)}"` : ''}`).join('\n');
  return {
    title: `${FEATURE_ENV_TITLE}: read the cluster settings`,
    prompt: [
      `Read the current value of these cluster settings of the feature-branch deployment of ${context.change} and record them in env.json. This task only reads the cluster: change nothing in it.`,
      list,
      featureRules(context.change, context.branch),
      `For each one, read the key in its ConfigMap, then set "state" in ${envFolder}/env.json: "linked" when the value is the linked value, "unlinked" otherwise, plus "current" (the value read) and "checkedAt" (ISO date and time). ${manifestRules(envFolder)} ${checkRules(envFolder)} Finish with a short table: link, current value, state; and say if a ConfigMap or key was not found.`,
    ].join('\n'),
  };
}
