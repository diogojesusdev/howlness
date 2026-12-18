import type { FeatureLinkResult, FeatureLinkTarget, LocalEnvLink } from '@howlness/protocol';

/**
 * What a link row's buttons mean, as text: the facts of the target a cluster link points at, the sentence that says what
 * Unlinking writes back, and the draft prompt for an agent that should record the link in env.json. Pure, so the row and
 * its tests read the same words.
 */

/** The facts a row shows about what it will change: the approved cluster target, or the file and key a machine writes. */
export interface LinkFact {
  term: string;
  value: string;
}

/** The approved target of a cluster link, whichever way the row learned it (an approval, or a review just made). */
const targetOf = (link: LocalEnvLink, reviewed: FeatureLinkTarget | null): FeatureLinkTarget | null =>
  reviewed ?? link.cluster?.target ?? null;

/** The value the row would put back, or null when there is nothing to go back to (the button stays disabled). */
export const unlinkValueOf = (link: LocalEnvLink): string | null => link.unlinkValue;

/** Whether Unlink is offered at all: linked, with a value to write back. */
export const canUnlink = (link: LocalEnvLink): boolean => link.status === 'linked' && !!unlinkValueOf(link) && link.canUnlink;

/**
 * What pressing Unlink really does, in one sentence: for a cluster link the write and the restart the approved target
 * carries; for a file link the write, and the restart the user has to make themselves (the app never restarts a dev
 * service on its own).
 */
export function unlinkSentence(link: LocalEnvLink, reviewed: FeatureLinkTarget | null = null): string {
  const value = unlinkValueOf(link) ?? '';
  const target = targetOf(link, reviewed);
  if (link.type === 'configmap' && target) {
    return `Sets ${target.namespace}/${target.configmap} key ${target.key} back to ${value} and restarts deployment ${target.deployment}.`;
  }
  if (link.type === 'configmap') {
    return `Sets ${link.namespace ?? 'the ConfigMap'}/${link.configmap ?? ''} key ${link.key} back to ${value} and restarts the approved deployment.`;
  }
  return `Sets ${link.key} back to ${value} in ${link.file ?? 'the linked file'}. Restart the service so it reads the value again.`;
}

/**
 * The facts the row shows before it changes anything: the same `<dt>/<dd>` facts the review popover lists, for both
 * kinds of link. Empty when the link cannot be switched at all (a detected hint, or nothing to write back).
 */
export function linkFacts(link: LocalEnvLink, reviewed: FeatureLinkTarget | null = null): LinkFact[] {
  const target = targetOf(link, reviewed);
  const value = unlinkValueOf(link);
  if (link.type === 'configmap' && target) {
    return [
      { term: 'Context', value: target.context },
      { term: 'Namespace', value: target.namespace },
      { term: 'ConfigMap', value: target.configmap },
      { term: 'Key', value: target.key },
      { term: 'Deployment', value: target.deployment },
      { term: 'Link value', value: target.value },
      { term: 'Unlink value', value: target.unlinkValue },
    ];
  }
  if (link.type === 'configmap') {
    return [
      { term: 'Namespace', value: link.namespace ?? 'unknown' },
      { term: 'ConfigMap', value: link.configmap ?? 'unknown' },
      { term: 'Key', value: link.key },
      { term: 'Link value', value: link.value },
      ...(value === null ? [] : [{ term: 'Unlink value', value }]),
    ];
  }
  return [
    { term: 'File', value: link.file ?? 'unknown' },
    { term: 'Key', value: link.key },
    { term: 'Link value', value: link.value },
    ...(value === null ? [] : [{ term: 'Unlink value', value }]),
  ];
}

/** What a link row's "Regenerate with AI" prompt asks for: record this link in env.json, with its exact setting. */
export interface LinkPromptInput {
  change: string;
  link: LocalEnvLink;
  /** The change's env folder, so the prompt can name the file it writes. */
  envDir: string;
  services: string[];
}

/**
 * The prompt for the new session that should record (or repair) this link in env.json: the pair, the setting, both
 * values and — for a cluster link — the target. It drafts, it never sends: the composer holds it for the user to edit.
 */
export function regenerateLinkPrompt(input: LinkPromptInput): string {
  const { link } = input;
  const dir = input.envDir.replace(/[\\/]+$/, '');
  const cluster = link.type === 'configmap';
  const target = targetOf(link, null);
  const lines = [
    `Record how ${link.from} reaches ${link.to} in ${dir}/env.json, so the ${cluster ? 'K8s env' : 'Local env'} panel can link and unlink it.`,
    '',
    `- Change: ${input.change}`,
    `- Services in env.json: ${input.services.length ? input.services.join(', ') : 'none listed'}`,
    `- Link: ${link.from} → ${link.to}`,
    `- Key: ${link.key}${link.file ? ` in ${link.file}` : ''}`,
    ...(link.setting && link.setting !== link.key ? [`- Setting (env.json): ${link.setting}`] : []),
    `- Link value: ${link.value}`,
    `- Unlink value: ${link.unlinkValue ?? 'none recorded yet'}`,
    ...(cluster
      ? [`- Cluster target: ${link.namespace ?? 'unknown'}/${link.configmap ?? 'unknown'} key ${link.key}, deployment ${target?.deployment ?? link.detail}`]
      : []),
    `- Write it to: ${dir}/env.json`,
    '',
    cluster
      ? 'Read the code to confirm which ConfigMap key and deployment the link really uses, and never guess production names: a namespace or context that looks like production is refused. '
        + 'Do not change anything in the cluster: the user reviews the target and presses Link or Unlink in the panel, which is the only write.'
      : 'Read the code to confirm which file and key the setting lives in, and use the real file, not a guessed one. '
        + 'Do not start, stop or restart any service: the panel writes the value and the user restarts the service.',
    'Change env.json only: nothing else in the change, and no application code.',
  ];
  return lines.join('\n');
}

/** The one-word label of a cluster link's last result. */
const CLUSTER_TEXT: Record<FeatureLinkResult['outcome'], string> = {
  approved: 'Approved', verified: 'Rollout verified', 'no-op': 'No change', refused: 'Refused', 'rolled-back': 'Rolled back', unresolved: 'Unresolved',
};

/**
 * What the row says about the last cluster check: its label and whether it is a warning. A rollout verified earlier, for
 * a deployment that has restarted since, is a warning that says so — never a silent claim that it still holds.
 */
export function clusterResultLabel(result: FeatureLinkResult): { text: string; warn: boolean } {
  const moved = result.stale === true;
  return {
    text: moved ? `${CLUSTER_TEXT[result.outcome]} (stale)` : CLUSTER_TEXT[result.outcome],
    warn: moved || (result.outcome !== 'verified' && result.outcome !== 'no-op'),
  };
}
