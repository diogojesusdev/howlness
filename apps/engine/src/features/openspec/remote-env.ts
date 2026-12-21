import type { LocalEnvLink, LocalEnvService } from '@howlness/protocol';
import { CLUSTER_LINK, featureRules, manifestRules } from './feature-env.js';

/**
 * The prompts of the env sessions the panel starts with one click (K8s env for a cluster service, Local env for two local ones)
 * The session discovers settings and writes env.json. Approved cluster
 * mutations are performed by the panel's separate fixed operation.
 *
 * The legacy tool knew the PBI's `ft-<id>`; here the deployment is found by the change's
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

/** The title prefix of a K8s env session, and of a Local env one: the stage the session runs, so the rail tags it with it. */
export const K8S_ENV_TITLE = 'K8s env';
export const LOCAL_ENV_TITLE = 'Local env';

const one = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim();

type LinkRef = Pick<LocalEnvLink, 'from' | 'to' | 'key' | 'value' | 'unlinkValue' | 'configmap' | 'namespace' | 'type'> & { file?: string | null };

const describe = (service: Pick<LocalEnvService, 'name' | 'remote' | 'namespace' | 'deployment' | 'url' | 'port'>): string => (service.remote
  ? `${one(service.name)} (feature-branch service in the cluster${service.namespace ? `, namespace ${one(service.namespace)}` : ''}${service.deployment ? `, deployment ${one(service.deployment)}` : ''}, address ${one(service.url)})`
  : `${one(service.name)} (local service${service.port ? `, port ${service.port}` : ''}${service.url ? `, address ${one(service.url)}` : ''})`);

/**
 * Makes one service call another, whatever the two are (local or
 * feature-branch): finds the setting that holds the address, adds the link to
 * env.json when it is not there yet. Only local file setup applies the link.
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
      ? `Both run in the cluster, so only read the cluster. Find the exact context and the key of ${one(from.name)}'s ConfigMap that holds the address of ${one(to.name)} (plain settings only), and verify that the named deployment consumes the key. Describe it as ${CLUSTER_LINK}. Record the address of ${one(to.name)} (${one(to.url)}) as "value", and the known default endpoint as "unlinkValue"; do not guess either value. Do not change the ConfigMap, restart anything, write a check script, or grant approval. The user reviews the target in the panel before switching it.`
      : `${one(from.name)} runs in the cluster and ${one(to.name)} runs on this machine: the cluster cannot reach localhost, so this needs a tunnel or a public address that this app does not set up. Change nothing, explain this in two sentences and stop.`
    : `${one(from.name)} runs on this machine, so the link is a file setting: find the setting that holds the address of ${one(to.name)} in ${one(from.name)}'s code (application properties or yml, .env, config), put the override in a git-ignored settings file (local-only ignore: \`git rev-parse --git-path info/exclude\`) or in ${envFolder}, never in a file git tracks, and describe it as {"from":"${one(from.name)}","to":"${one(to.name)}","setting":"<short description>","file":"<absolute path>","key":"<setting name>","value":"${to.remote ? one(to.url) : `http://localhost:${to.port || '<port>'}`}","unlinkValue":"<the value it has when not linked: the shared test or development address it uses now, or what it falls back to>"}. A link without an unlinkValue cannot be undone in the app, so always give one; if the setting has no value to go back to, make the code read an override from the settings file and fall back to its current address, and use that address as the unlinkValue. ${to.remote ? `${one(to.name)} is a feature-branch service, so this makes the local ${one(from.name)} call it. ` : ''}Write the value to the file, then tell me to restart ${one(from.name)} (restart it yourself only if its stop and start commands in env.json do it safely).`;
  return {
    // A pair with a cluster service is the K8s env stage's job; two local services are the Local env stage's.
    title: `${from.remote || to.remote ? K8S_ENV_TITLE : LOCAL_ENV_TITLE}: link ${from.name} to ${to.name}`,
    prompt: [
      `Set up a link for ${describe(from)} to call ${describe(to)} (change ${context.change}). The environment folder is ${envFolder}.${note ? ` My hint: ${one(note)}` : ''}`,
      known
        ? `env.json already has a link for this pair${known.type === 'configmap' ? ` (cluster setting: key "${one(known.key)}" of ConfigMap "${one(known.configmap)}")` : known.key ? ` (setting "${one(known.key)}" in ${one(known.file)})` : ''}: use it, and fix it if it is wrong.`
        : 'env.json has no link for this pair yet.',
      featureRules(context.change, context.branch),
      how,
      `Then record the link in ${envFolder}/env.json (add it to "links", or update it; for a cluster setting record "current", "checkedAt", and "state" only when the current value matches one of the known values). ${manifestRules(envFolder)} If you cannot find the setting, say what you looked at and ask me instead of guessing. Finish with what you found and what the user can do in the panel.`,
    ].join('\n'),
  };
}

/** Reads the cluster settings of the links and records their state (changes nothing in the cluster). */
export function refreshClusterStep(context: RemoteEnvContext, links: LinkRef[]): RemoteEnvStep {
  const { envFolder } = context;
  const list = links.map((link) => `- ${one(link.from)} → ${one(link.to)}: key "${one(link.key)}" of ConfigMap "${one(link.configmap)}" in "${one(link.namespace)}"; linked = "${one(link.value)}"${link.unlinkValue ? `, unlinked = "${one(link.unlinkValue)}"` : ''}`).join('\n');
  return {
    title: `${K8S_ENV_TITLE}: read the cluster settings`,
    prompt: [
      `Read the current value of these cluster settings of the feature-branch deployment of ${context.change} and record them in env.json. This task only reads the cluster: change nothing in it.`,
      list,
      featureRules(context.change, context.branch),
      `For each one, read the key in its ConfigMap, then set "state" in ${envFolder}/env.json: "linked" when the value is the linked value, "unlinked" when it is the known default, and otherwise leave state empty. Add "current" (the value read) and "checkedAt" (ISO date and time). ${manifestRules(envFolder)} Do not write check scripts. Finish with a short table: link, current value, state; and say if a ConfigMap or key was not found.`,
    ].join('\n'),
  };
}
