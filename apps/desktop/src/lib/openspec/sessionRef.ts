import type { SessionSummary } from '@howlness/protocol';
import { leadRole, leadTitle } from '../orchestration';
import { rowSubject, shortSubject } from './repoGroups';

/**
 * How a session is named where something only points at it (a "Related sessions" line, an inline reference chip, a
 * "Go back to" button, the `/` menu). An OpenSpec session is its stage and what that run is for ("Runbook",
 * "sprint-config"), exactly as the rail says it; its change id is the same on every row of one change, so it names
 * nothing there and only shows up (`other`) when the session belongs to a different change than the reader is in.
 * Pure, so it is unit-tested; the components draw the parts.
 */
export interface SessionRefName {
  /** The coloured tag before the name: the stage, or "Change Master"; empty for an ordinary session. */
  tag: string;
  /** Which tag colours apply: a stage's own, the Change Master's, or none. */
  kind: 'stage' | 'master' | '';
  /** What follows the tag: the run's subject (repo names shortened, owners dropped) or an ordinary session's title. */
  name: string;
  /** The change when it is not the reader's own (muted, at the end of the line); empty otherwise. */
  other: string;
  /** The whole thing as one plain line, for places that cannot draw a tag. */
  text: string;
}

type Named = Pick<SessionSummary, 'title' | 'kind' | 'openspec'>;

export interface SessionRefOptions {
  /** The change the reader is in; a session of another change (or any when this is empty) keeps its change in `other`. */
  from?: string | null;
  /** The change's repo short names, when loaded (`railRepos.names`). */
  names?: ReadonlyMap<string, string> | null;
}

export function sessionRefName(session: Named, { from = null, names = null }: SessionRefOptions = {}): SessionRefName {
  const tagged = session.openspec ?? null;
  const stage = tagged?.stage ?? '';
  let tag = '';
  let kind: SessionRefName['kind'] = '';
  let name: string;
  if (stage) {
    tag = stage;
    kind = 'stage';
    name = tagged?.subject ? rowSubject(shortSubject(tagged.subject, names ?? new Map())) : '';
  } else if (leadRole(session) === 'change master') {
    tag = leadTitle('change master');
    kind = 'master';
    name = '';
  } else {
    name = session.title || 'Untitled session';
  }
  const other = kind && tagged?.change && tagged.change !== from ? tagged.change : '';
  return { tag, kind, name, other, text: [tag, name, other].filter(Boolean).join(' · ') };
}
