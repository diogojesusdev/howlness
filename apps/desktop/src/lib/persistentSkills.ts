/** What "persistent" means for a skill (ADR-0089), said the same way in every place the user can set it. */
export const PERSISTENT_HELP = 'Mark a skill persistent to keep its full instructions, word for word, when a session is compacted or starts a fresh context. '
  + 'It applies once a session has read the skill; sessions that never read it are not given it. Agents can also pin a skill for one session.';

/** The tooltip and label of the pin button of one skill. */
export function persistentTip(name: string, persistent: boolean, where: 'everywhere' | 'here'): string {
  const scope = where === 'here' ? 'in this workspace' : 'in every workspace';
  return persistent
    ? `Persistent ${scope}: once a session reads ${name}, its instructions are kept word for word across compactions. Click to stop.`
    : `Not persistent ${scope}. Click to keep ${name}'s instructions word for word across compactions once a session reads it.`;
}
