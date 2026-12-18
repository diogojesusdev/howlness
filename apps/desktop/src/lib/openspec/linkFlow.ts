import type { LinkEnv } from './changeGraph';

/**
 * The graph's "link two services" flow: which Link dot is the source, which dots of the other lanes are its targets, and
 * the request the confirm popover sends. Pure (no store, no DOM), so the matching and the payload are unit-tested.
 */

/** One Link dot of a lane: the lane's local services or its cluster (K8S) ones. */
export interface LinkDotRef {
  lane: string;
  env: LinkEnv;
}

/** A Link dot that can be linked: the lane's service in that environment, and the short name the popover shows. */
export interface LinkDot extends LinkDotRef {
  service: string;
  label: string;
}

/** The graph's id for a lane's Link dot (`linkNode` in changeGraph.ts). */
export const linkDotId = (dot: LinkDotRef): string => `${dot.lane}:Link:${dot.env}`;

/** The lane and environment a Link dot's id stands for, or null for any other graph id. */
export function linkDotOf(id: string | null | undefined): LinkDotRef | null {
  const match = /^(.*):Link:(local|k8s)$/.exec(id ?? '');
  return match ? { lane: match[1]!, env: match[2] as LinkEnv } : null;
}

/**
 * The dots a source can link to: the OTHER lanes' dots of the same environment (a Local dot only targets other lanes'
 * local services, a K8S dot only their cluster ones), skipping any lane that has no service to link in it.
 */
export function linkTargetsOf(source: LinkDotRef, dots: readonly LinkDot[]): LinkDot[] {
  return dots.filter((dot) => dot.env === source.env && dot.lane !== source.lane);
}

/**
 * What Start sends: the same `link-services` session the old link form started — the two services' names, and the
 * optional hint only when something was typed in it.
 */
export function linkPairInput(
  from: Pick<LinkDot, 'service'>,
  to: Pick<LinkDot, 'service'>,
  note: string,
): { kind: 'link-services'; from: string; to: string; note?: string } {
  const trimmed = note.trim();
  return { kind: 'link-services', from: from.service, to: to.service, ...(trimmed ? { note: trimmed } : {}) };
}

/** The confirm popover's one line: `shortName(from) → shortName(to)`. */
export const linkPairLabel = (from: Pick<LinkDot, 'label'>, to: Pick<LinkDot, 'label'>): string => `${from.label} → ${to.label}`;
