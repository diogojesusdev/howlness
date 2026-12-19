import type { OpenSpecUpdateCheck, OpenSpecVersions } from '@howlness/protocol';

/**
 * What the OpenSpec version checker says and offers, pure so it is unit-tested: how a version stands against the newest
 * on npm, whether an "Update both" moves the CLI and the folder's resources together, the list of versions a folder's
 * OpenSpec resources can be switched to (the whole npm list, never cut short), and the words on the buttons and rows.
 * Shared by the Workspace settings tag (`StoreVersion`) and the Validate tab's panel (`OpenSpecVersionPanel`).
 */

/** Dotted numbers compared part by part; anything that is not a number counts as 0. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map((part) => parseInt(part, 10) || 0);
  const right = b.split('.').map((part) => parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

/** The newest OpenSpec version known from a check: the newest on npm, else the one the CLI named; null when neither. */
export function latestVersion(check: OpenSpecUpdateCheck | null | undefined): string | null {
  return check?.available[0] ?? check?.cli.latest ?? null;
}

/** Whether the CLI says a newer version exists and names an update command howlness may run for it. */
export function cliUpdateReady(check: OpenSpecUpdateCheck | null | undefined): boolean {
  return !!check?.cli.updateAvailable && check.cli.canUpdate;
}

/** Whether the CLI or the folder's OpenSpec resources are behind the newest version known (the section's status chip). */
export function versionsBehind(versions: OpenSpecVersions | null | undefined, check: OpenSpecUpdateCheck | null | undefined): boolean {
  const latest = latestVersion(check);
  if (!versions || !latest) return false;
  const cli = versions.cli?.found ? versions.cli.version : null;
  const store = versions.store.version;
  return (!!cli && compareVersions(latest, cli) > 0) || (!!store && compareVersions(latest, store) > 0);
}

/**
 * The version an "Update both" action moves to: the newest one when the CLI can run its own update and the folder's
 * OpenSpec resources are also behind it; null otherwise. A folder with skills of an unknown version (2.2.0+ without
 * a record) counts as behind, since it may still be older.
 */
export function updateBothTarget(versions: OpenSpecVersions | null | undefined, check: OpenSpecUpdateCheck | null | undefined): string | null {
  const latest = latestVersion(check);
  if (!versions || !latest || !cliUpdateReady(check)) return null;
  const cli = versions.cli?.found ? versions.cli.version : null;
  if (!cli || compareVersions(latest, cli) <= 0) return null;
  const store = versions.store;
  const storeBehind = store.version ? compareVersions(latest, store.version) > 0 : store.hasSkills;
  return storeBehind ? latest : null;
}

export type VersionStanding = 'missing' | 'unknown' | 'latest' | 'behind';

/** How a version stands against the newest one: missing (not there), unknown (nothing to compare with), latest, behind. */
export function versionStanding(current: string | null | undefined, latest: string | null | undefined): VersionStanding {
  if (!current) return 'missing';
  if (!latest) return 'unknown';
  return compareVersions(current, latest) >= 0 ? 'latest' : 'behind';
}

/** The words beside a version: up to date, or the newer version to move to. Empty when there is nothing to say. */
export function standingText(standing: VersionStanding, latest: string | null): string {
  if (standing === 'latest') return 'up to date';
  if (standing === 'behind') return latest ? `v${latest} available` : 'newer version available';
  return '';
}

export interface VersionOption {
  value: string;
  label: string;
}

/**
 * The versions a folder's OpenSpec resources can be switched to, newest first: every version npm lists (no cut, so any
 * older version can still be picked), plus the folder's own current version and the newest known when npm could not be
 * read (a check that failed still leaves the current version to show). The newest and the current one are marked.
 */
export function versionOptions(
  available: readonly string[],
  current: string | null,
  latest: string | null,
  fallback: string | null = null,
): VersionOption[] {
  const all = new Set<string>(available.filter((version) => !!version));
  if (current) all.add(current);
  if (latest) all.add(latest);
  if (all.size === 0 && fallback) all.add(fallback);
  return [...all]
    .sort((a, b) => compareVersions(b, a))
    .map((version) => ({
      // A version that is both the newest and the folder's own is marked once: it fits beside its action.
      value: version,
      label: `${version}${version === current ? ' (current)' : version === latest ? ' (latest)' : ''}`,
    }));
}

/** The picked version when it is still on offer, else the newest one, else the current one (never an empty pick). */
export function chosenVersion(options: readonly VersionOption[], picked: string, latest: string | null, current: string | null): string {
  if (picked && options.some((option) => option.value === picked)) return picked;
  if (latest && options.some((option) => option.value === latest)) return latest;
  return current && options.some((option) => option.value === current) ? current : (options[0]?.value ?? '');
}

/** The store update button's verb: switching when an older version is picked, updating otherwise. */
export function storeActionVerb(choice: string, current: string | null): string {
  return current && choice && compareVersions(choice, current) < 0 ? 'Switch' : 'Update';
}

/**
 * Whether the store update button has nothing to do: that exact version is already the folder's own. A "minimum"
 * version (skills of 2.2.0+ whose real version is unknown) may be chosen even when it equals the label shown.
 */
export function storeChoiceDisabled(choice: string, current: string | null, minimum: boolean): boolean {
  return !choice || (!!current && choice === current && !minimum);
}

/** The folder's skills against the newest version (the Workspace settings tag's warning state). */
export function skillsOutdated(versions: OpenSpecVersions | null, check: OpenSpecUpdateCheck | null): boolean {
  const current = versions?.store.version ?? null;
  const latest = latestVersion(check);
  return !!current && !!latest && compareVersions(latest, current) > 0;
}

/** Where the folder's skill version came from, in the app's words. */
export function skillsSourceNote(versions: OpenSpecVersions | null): string {
  if (!versions) return '';
  if (versions.store.version) {
    return versions.store.minimum ? 'From 2.2.0 on, skill files carry no version.'
      : versions.store.source === 'cli' ? 'Detected from your CLI\'s skill files.'
        : versions.store.source === 'recorded' ? 'Recorded when howlness last updated them.' : '';
  }
  return versions.store.hasSkills ? 'The skill files carry no version.' : 'No OpenSpec skills found in this folder.';
}

/** Whether a check came back with no newest version at all (npm unreachable and no latest from the CLI). */
export function checkUnavailable(check: OpenSpecUpdateCheck | null): boolean {
  return !!check && latestVersion(check) === null;
}

/** Why the newest version could not be read, in one sentence; empty when the check found one. */
export function checkNote(check: OpenSpecUpdateCheck | null): string {
  if (!check || latestVersion(check) !== null) return '';
  return check.cli.error ? `Could not check the newest version: ${check.cli.error}` : 'Could not check the newest version (npm could not be reached).';
}
