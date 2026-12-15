import type { CustomStage } from '@howlness/protocol';

/**
 * The "Feature env" stage (Phase 5.2, from MAI Workstation's `remoteEnv.js`):
 * a session that finds the change's feature-branch deployment in a
 * Kubernetes cluster and records it in env.json (`remote: true` services and
 * `type: "configmap"` links), which the panel's Local env section then shows
 * read-only. The app itself never talks to the cluster: the session does,
 * with the Kubernetes MCP server (`mcp: ['kubernetes']`, attached to this
 * stage's sessions only, its destructive tools disabled).
 *
 * Generalised from MAI: no PBI number (the deployment is found by the
 * change's branch or id, or the user names it), no team kubeconfig or
 * knowledge skill. MAI's check scripts are kept: the session writes a
 * read-only one per cluster link and the app runs it itself (`check` in
 * env.json) to show the link's state without a session.
 *
 * The panel's buttons start this stage with one job each (see `remote-env.ts`).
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
export const CLUSTER_LINK = '{"from":"<service that calls>","to":"<service that is called>","type":"configmap","setting":"<short description>","namespace":"<namespace>",'
  + '"configmap":"<configmap name>","key":"<setting name>","value":"<value when linked>","unlinkValue":"<value when not linked: the value found in the cluster>",'
  + '"restart":"deployment/<name>","state":"linked or unlinked","current":"<value read now>","checkedAt":"<ISO date and time of the reading>","check":"check-<from>-<to>.ps1"}';

/**
 * The check script of a cluster link: the app runs it itself (no session) to
 * show whether the link is set (`runCheckScript` in localenv.ts). The agent
 * writes it once, next to env.json.
 */
export const checkRules = (envFolder: string): string => `Also write a check script for each cluster link and set its "check" field in env.json to the file name (relative to ${envFolder}, for example check-<from>-<to>.ps1; use .sh or .js on a machine without PowerShell). `
  + 'The script must be deterministic and read-only: one `kubectl get configmap <name> -n <namespace> -o jsonpath=\'{.data.<key>}\'` (escape dots in the key as \\.) with an explicit --kubeconfig and --context, '
  + 'the ones the Kubernetes MCP server uses; never create, patch, delete or exec, never read Secrets, and no prompts or interactive login. '
  + 'It prints only the current value of the key on the first line of stdout and exits 0; on any error it prints the reason to stderr and exits non-zero. '
  + 'It must work from a plain shell without the agent, within 30 seconds. Run it once to test it and make sure the value matches what you read through the Kubernetes MCP. '
  + 'If kubectl is not installed or cannot reach the cluster from a plain shell, leave "check" out and tell me why.';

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
  + `A link whose caller runs in the cluster is a cluster setting: ${CLUSTER_LINK}, with "state" and "current" read now. ${checkRules('{env folder}')} `
  + 'A link from a service that runs on this machine to a feature service is a file link as the Local env stage writes them ("file" is git-ignored or in {env folder}, '
  + '"value" is the feature service address, "unlinkValue" the shared test or development address it uses now).\n'
  + 'To change a cluster link later (link, unlink or read it again), I start this stage again and say which: then change only that one key, restart what reads it, '
  + 'and record "state", "current" and "checkedAt" in env.json.\n'
  + 'Finish with a short table: each remote service with its address and whether it answers, and each link with the setting it changes and its current value. '
  + 'Add what applies to each repo under a "Feature deployment" heading in that repo\'s runbook, {env folder}/runbooks/<repo>.md (the repo\'s name with every character other than letters, digits, ".", "_" and "-" replaced by "-"); create it when it does not exist yet.';

export const FEATURE_ENV_EXAMPLE: CustomStage = {
  name: FEATURE_ENV_STAGE,
  step: 'Apply',
  words: ['feature-env'],
  own: null,
  preset: null,
  task: FEATURE_ENV_TASK,
  context: 'The code is in {target repos}. The feature deployment is described in {env folder}/env.json (remote services and cluster links). Read it first; '
    + 'change only what my notes ask for in the cluster, one key at a time, and record the result there. Never touch production or a secret.',
  check: false,
  icon: '☸️',
  tier: 'normal',
  mcp: [KUBERNETES_MCP],
};
