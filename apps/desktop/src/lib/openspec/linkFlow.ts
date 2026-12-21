import { canonicalStageName } from '@howlness/protocol';
import type { LinkEnv } from './changeGraph';

/**
 * The graph's "link two services" flow: which Link halves a source half can link to, what the hover hint says, and the
 * request the confirm popover sends. Pure (no store, no DOM), so the matching and the payload are unit-tested.
 */

/** The hint a Link half shows on hover: linking is drag-and-drop only, onto another lane's half of the same environment. */
export const linkDragHint = (env: LinkEnv): string => `Drag onto another lane's ${env === 'k8s' ? 'K8s' : 'Local'} to link`;

/** One Link half of a lane: the lane's local services or its cluster (K8s) ones. */
export interface LinkDotRef {
  lane: string;
  env: LinkEnv;
}

/** A Link half that can be linked: the lane's service in that environment, and the short name the popover shows. */
export interface LinkDot extends LinkDotRef {
  service: string;
  label: string;
}

/** The graph's id for a lane's Link half (`linkNode` in changeGraph.ts). */
export const linkDotId = (dot: LinkDotRef): string => `${dot.lane}:Link:${dot.env}`;

/** The lane and environment a Link half's id stands for, or null for any other graph id. */
export function linkDotOf(id: string | null | undefined): LinkDotRef | null {
  const match = /^(.*):Link:(local|k8s)$/.exec(id ?? '');
  return match ? { lane: match[1]!, env: match[2] as LinkEnv } : null;
}

/**
 * The dots a source can link to: the OTHER lanes' dots of the same environment (a Local dot only targets other lanes'
 * local services, a K8s dot only their cluster ones), skipping any lane that has no service to link in it.
 */
export function linkTargetsOf(source: LinkDotRef, dots: readonly LinkDot[]): LinkDot[] {
  return dots.filter((dot) => dot.env === source.env && dot.lane !== source.lane);
}

/**
 * What Start sends: the `link-services` session the graph starts — the two services' names.
 */
export function linkPairInput(
  from: Pick<LinkDot, 'service'>,
  to: Pick<LinkDot, 'service'>,
): { kind: 'link-services'; from: string; to: string } {
  return { kind: 'link-services', from: from.service, to: to.service };
}

/** The confirm popover's one line: `shortName(from) → shortName(to)`. */
export const linkPairLabel = (from: Pick<LinkDot, 'label'>, to: Pick<LinkDot, 'label'>): string => `${from.label} → ${to.label}`;

/**
 * The stage a link pair runs as: a pair with a cluster service discovers a ConfigMap setting (the K8s env stage); two
 * local services only edit a git-ignored settings file and env.json, which the Local env stage owns.
 */
export const linkStageOf = (from: Pick<LinkDot, 'env'>, to: Pick<LinkDot, 'env'>): 'Local env' | 'K8s env' =>
  from.env === 'k8s' || to.env === 'k8s' ? 'K8s env' : 'Local env';

/** Where a stage that is off is turned on (the app-wide Optional stages list). */
export const STAGE_OFF_HINT = 'Settings → OpenSpec → Optional stages';

/**
 * Why the pair cannot start from the graph, or null when it can: the stage the pair runs as must be on in the change's
 * stages (`ChangeDetail.actions` lists the stages a change can run, so an off stage is missing from it). The popover
 * says this before Start, instead of letting the start fail with a toast.
 */
export function linkStageOff(
  from: Pick<LinkDot, 'env'>,
  to: Pick<LinkDot, 'env'>,
  stageNames: Iterable<string>,
): string | null {
  const stage = linkStageOf(from, to);
  for (const name of stageNames) if (canonicalStageName(name) === stage) return null;
  return `The ${stage} stage is off: turn it on in ${STAGE_OFF_HINT} to link these services.`;
}
