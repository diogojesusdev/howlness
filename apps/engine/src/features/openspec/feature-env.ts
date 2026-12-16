import type { CustomStage } from '@howlness/protocol';

/**
 * The "Feature env" stage (Phase 5.2, from MAI Workstation's `remoteEnv.js`):
 * a session that finds the change's feature-branch deployment in a
 * Kubernetes cluster and records it in env.json (`remote: true` services and
 * `type: "configmap"` links). The panel's fixed operation can switch these
 * after operator approval; the discovery session only proposes a target.
 *
 * Generalised from MAI: no PBI number (the deployment is found by the
 * change's branch or id, or the user names it), no team kubeconfig or
 * knowledge skill. The discovery and setup buttons run this stage with one
 * job each (see `remote-env.ts`).
 */

export const FEATURE_ENV_STAGE = 'Feature env';
export const KUBERNETES_MCP = 'kubernetes';

export const RULES = 'Use the Kubernetes MCP tools (its default context and namespace unless I say otherwise). '
  + 'Feature-branch deployments carry the name of their branch or change: list the resources first and filter by a name that contains {change} or the last part of {branch}. '
  + 'If nothing matches, ask me for the name instead of guessing. '
  + 'Never touch production, never use a namespace that looks like production, and never change a resource that does not belong to this feature. Stop and tell me if a namespace or name does not look right. '
  + 'Never print or save a secret (Secret resources, tokens, passwords): only plain settings such as URLs.';

export const MANIFEST_RULES = 'Keep env.json in {env folder} valid JSON (no comments) and change only what this task says: every other service and link stays exactly as it is. '
  + 'Read it first and write it back whole. If it does not exist yet, create it as {"services":[...],"links":[...]}.';

export const REMOTE_SERVICE = '{"name":"<unique name>","repo":"<owner/repo>","remote":true,"url":"https://<public address>/","health":"https://<address that answers when it is up>",'
  + '"namespace":"<namespace>","deployment":"<deployment name>","feature":"<the name you matched>"}';
export const CLUSTER_LINK = '{"from":"<service that calls>","to":"<service that is called>","type":"configmap","setting":"<short description>","context":"<exact kubectl context>","namespace":"<namespace>",'
  + '"configmap":"<configmap name>","key":"<setting name>","value":"<value when linked>","unlinkValue":"<value when not linked: the value found in the cluster>",'
  + '"restart":"deployment/<name>","state":"linked or unlinked when known","current":"<value read now>","checkedAt":"<ISO date and time of the reading>"}';

/** The rules every Feature env session follows, with the change's own name instead of the stage template's variables. */
export const featureRules = (change: string, branch: string | null): string => RULES
  .replaceAll('{change}', change)
  .replaceAll('{branch}', branch || change);

/** The same rule for keeping env.json whole. */
export const manifestRules = (envFolder: string): string => MANIFEST_RULES.replaceAll('{env folder}', envFolder);

const FEATURE_ENV_TASK = 'Find the feature-branch deployment of {change} (branch {branch}) in the Kubernetes cluster and describe it in env.json, so the app can show it and its links. '
  + 'The code is in {target repos}. The environment folder is {env folder}.\n'
  + `${RULES}\n`
  + 'This task only reads the cluster: change nothing in it. List the deployments, services and ingresses or routes of the feature. '
  + 'For each service, work out its public address (ingress or route host, with https) and a URL that answers when it is up (a health endpoint, or the base address), '
  + 'check that it answers, and match it to its repo from the list above. Then read the ConfigMaps of those deployments (plain settings only) and find the keys that hold the address of another service.\n'
  + `Write what you found in {env folder}/env.json. ${MANIFEST_RULES} Add or replace only the entries of this feature: remote services ${REMOTE_SERVICE} and links. `
  + `A link whose caller runs in the cluster is a cluster setting: ${CLUSTER_LINK}, with "state" and "current" read now. Verify that the deployment consumes the named key. If the context, deployment, or two endpoint values are not known, say so rather than guessing. `
  + 'A link from a service that runs on this machine to a feature service is a file link as the Local env stage writes them ("file" is git-ignored or in {env folder}, '
  + '"value" is the feature service address, "unlinkValue" the shared test or development address it uses now).\n'
  + 'Do not write check scripts or attempt to grant approval. To switch a cluster link, the user approves the exact target in the K8S Env panel, then clicks Link or Unlink there.\n'
  + 'Finish with a short table: each remote service with its address and whether it answers, and each link with the setting it changes and its current value. '
  + 'Write one K8S env runbook per repo that has a feature deployment, as {env folder}/runbooks/<repo>.k8s.md (the repo\'s name with every character other than letters, digits, ".", "_" and "-" replaced by "-"; create the folder when needed): '
  + 'its services and addresses in the cluster, how to check they are up, the ConfigMap settings that link it to other services and how to switch them (the user approves and clicks Link in the K8S Env tab). '
  + 'Never put a secret in it. Do not touch the repo\'s Local env runbook (<repo>.local.md).';

export const FEATURE_ENV_EXAMPLE: CustomStage = {
  name: FEATURE_ENV_STAGE,
  step: 'Apply',
  words: ['feature-env'],
  own: null,
  preset: null,
  task: FEATURE_ENV_TASK,
  context: 'The code is in {target repos}. The feature deployment is described in {env folder}/env.json (remote services and cluster links). Read it first; '
    + 'discover cluster settings without changing them. Never touch production or a secret.',
  check: false,
  icon: '☸️',
  tier: 'normal',
  mcp: [KUBERNETES_MCP],
};
