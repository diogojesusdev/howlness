import { describe, expect, it } from 'vitest';
import type { OpenSpecUpdateCheck, OpenSpecVersions } from '@howlness/protocol';
import {
  checkNote, checkUnavailable, chosenVersion, cliUpdateReady, compareVersions, latestVersion, skillsOutdated, skillsSourceNote,
  standingText, storeActionVerb, storeChoiceDisabled, updateBothTarget, versionOptions, versionStanding, versionsBehind,
} from './versionInfo';

const check = (available: string[], cli: Partial<OpenSpecUpdateCheck['cli']> = {}): OpenSpecUpdateCheck => ({
  cli: { version: '2.3.0', latest: null, updateAvailable: false, command: null, canUpdate: false, error: null, ...cli },
  available,
});

const versions = (store: Partial<OpenSpecVersions['store']> = {}, cliVersion: string | null = '2.3.0', behind = false): OpenSpecVersions => ({
  cli: cliVersion ? { found: true, version: cliVersion, path: 'C:/bin/openspec', error: null } : { found: false, version: null, path: null, error: 'not found' },
  store: { version: '2.3.0', minimum: false, source: 'skills', versions: [], router: true, hasSkills: true, ...store },
  behind,
});

describe('compareVersions', () => {
  it('compares dotted versions part by part and treats missing parts as 0', () => {
    expect(compareVersions('2.4.1', '2.3.0')).toBeGreaterThan(0);
    expect(compareVersions('2.3.0', '2.4.1')).toBeLessThan(0);
    expect(compareVersions('2.3.0', '2.3.0')).toBe(0);
    expect(compareVersions('2.3', '2.3.0')).toBe(0);
    expect(compareVersions('2.10.0', '2.9.9')).toBeGreaterThan(0);
  });
});

describe('versionStanding', () => {
  it('says latest, behind, missing or unknown against the newest version', () => {
    expect(versionStanding('2.4.1', '2.4.1')).toBe('latest');
    expect(versionStanding('2.3.0', '2.4.1')).toBe('behind');
    expect(versionStanding(null, '2.4.1')).toBe('missing');
    expect(versionStanding('2.3.0', null)).toBe('unknown');
    expect(standingText('latest', '2.4.1')).toBe('up to date');
    expect(standingText('behind', '2.4.1')).toBe('v2.4.1 available');
    expect(standingText('unknown', null)).toBe('');
  });

  it('reads the newest version from the npm list first, else the one the CLI named', () => {
    expect(latestVersion(check(['2.4.1', '2.4.0']))).toBe('2.4.1');
    expect(latestVersion(check([], { latest: '2.4.1' }))).toBe('2.4.1');
    expect(latestVersion(check([], { latest: null }))).toBeNull();
    expect(latestVersion(null)).toBeNull();
  });
});

describe('versionOptions', () => {
  const list = Array.from({ length: 30 }, (_, index) => `1.${index}.0`).concat(['2.4.1', '2.4.0', '2.3.0']);

  it('offers every available version, newest first, never cut short, newest and current marked', () => {
    const options = versionOptions(list, '2.3.0', '2.4.1');
    expect(options).toHaveLength(list.length);
    expect(options[0]).toEqual({ value: '2.4.1', label: '2.4.1 (latest)' });
    expect(options.map((option) => option.value)).toContain('1.0.0');
    expect(options.find((option) => option.value === '2.3.0')?.label).toBe('2.3.0 (current)');
    // An older version can be picked too: the downgrade path.
    expect(options.find((option) => option.value === '1.17.0')).toBeDefined();
  });

  it('marks one version as both latest and current once, and offers the current or newest when the npm list is empty', () => {
    expect(versionOptions(['2.4.1'], '2.4.1', '2.4.1')).toEqual([{ value: '2.4.1', label: '2.4.1 (current)' }]);
    expect(versionOptions([], '2.3.0', null)).toEqual([{ value: '2.3.0', label: '2.3.0 (current)' }]);
    expect(versionOptions([], null, '2.4.1', '2.3.0')).toEqual([{ value: '2.4.1', label: '2.4.1 (latest)' }]);
    expect(versionOptions([], null, null, '2.3.0')).toEqual([{ value: '2.3.0', label: '2.3.0' }]);
    expect(versionOptions([], null, null, null)).toEqual([]);
  });

  it('keeps the folder\'s own version in the list even when npm does not publish it', () => {
    const options = versionOptions(['2.4.1'], '2.3.0-local', '2.4.1');
    expect(options.map((option) => option.value)).toEqual(['2.4.1', '2.3.0-local']);
    expect(options[1]?.label).toBe('2.3.0-local (current)');
  });
});

describe('chosenVersion', () => {
  const options = versionOptions(['2.4.1', '2.4.0', '2.3.0'], '2.3.0', '2.4.1');

  it('starts on the newest, keeps what the user picked while it is on offer, and falls back to the current one', () => {
    expect(chosenVersion(options, '', '2.4.1', '2.3.0')).toBe('2.4.1');
    expect(chosenVersion(options, '2.4.0', '2.4.1', '2.3.0')).toBe('2.4.0');
    expect(chosenVersion(options, '9.9.9', '2.4.1', '2.3.0')).toBe('2.4.1');
    expect(chosenVersion(options, '', null, '2.3.0')).toBe('2.3.0');
    expect(chosenVersion([], '', null, null)).toBe('');
  });
});

describe('store action wording', () => {
  it('says Update to a newer version and Switch to an older one', () => {
    expect(storeActionVerb('2.4.1', '2.3.0')).toBe('Update');
    expect(storeActionVerb('2.4.1', null)).toBe('Update');
    expect(storeActionVerb('2.3.0', '2.3.0')).toBe('Update');
    expect(storeActionVerb('2.1.0', '2.3.0')).toBe('Switch');
  });

  it('disables the action when that version is already the folder\'s own, unless the version is only a minimum', () => {
    expect(storeChoiceDisabled('2.3.0', '2.3.0', false)).toBe(true);
    expect(storeChoiceDisabled('2.3.0', '2.3.0', true)).toBe(false);
    expect(storeChoiceDisabled('2.4.1', '2.3.0', false)).toBe(false);
    expect(storeChoiceDisabled('2.1.0', '2.3.0', false)).toBe(false);
    expect(storeChoiceDisabled('', '2.3.0', false)).toBe(true);
  });
});

describe('the rows\' notes', () => {
  it('says whether the folder\'s resources are older than the newest version', () => {
    expect(skillsOutdated(versions(), check(['2.4.1']))).toBe(true);
    expect(skillsOutdated(versions({ version: '2.4.1' }), check(['2.4.1']))).toBe(false);
    expect(skillsOutdated(versions(), check([]))).toBe(false);
    expect(skillsOutdated(null, check(['2.4.1']))).toBe(false);
  });

  it('names where the folder\'s skill version came from', () => {
    expect(skillsSourceNote(versions())).toBe('');
    expect(skillsSourceNote(versions({ source: 'cli' }))).toBe('Detected from your CLI\'s skill files.');
    expect(skillsSourceNote(versions({ source: 'recorded' }))).toBe('Recorded when howlness last updated them.');
    expect(skillsSourceNote(versions({ minimum: true }))).toBe('From 2.2.0 on, skill files carry no version.');
    expect(skillsSourceNote(versions({ version: null, hasSkills: false }))).toBe('No OpenSpec skills found in this folder.');
    expect(skillsSourceNote(versions({ version: null, hasSkills: true }))).toBe('The skill files carry no version.');
  });

  it('explains a check that found no newest version (offline, or a CLI that could not answer)', () => {
    expect(checkUnavailable(check(['2.4.1']))).toBe(false);
    expect(checkUnavailable(check([], { error: 'The OpenSpec CLI was not found.' }))).toBe(true);
    expect(checkNote(check(['2.4.1']))).toBe('');
    expect(checkNote(check([], { error: 'npm: ETIMEDOUT' }))).toBe('Could not check the newest version: npm: ETIMEDOUT');
    expect(checkNote(check([], { latest: null, error: null }))).toBe('Could not check the newest version (npm could not be reached).');
    // A CLI-only answer still tells the newest version, so nothing is said about npm.
    expect(checkNote(check([], { latest: '2.4.1' }))).toBe('');
  });
});

describe('updating the CLI and the folder together', () => {
  const updatable = (cli: Partial<OpenSpecUpdateCheck['cli']> = {}) => check(['2.4.1', '2.3.0'], { updateAvailable: true, command: 'openspec install', canUpdate: true, ...cli });

  it('offers the CLI update only when the CLI named a command the app can run', () => {
    expect(cliUpdateReady(updatable())).toBe(true);
    expect(cliUpdateReady(updatable({ canUpdate: false }))).toBe(false);
    expect(cliUpdateReady(updatable({ updateAvailable: false }))).toBe(false);
    expect(cliUpdateReady(null)).toBe(false);
  });

  it('says when either the CLI or the folder is behind the newest version', () => {
    expect(versionsBehind(versions({ version: '2.3.0' }), check(['2.4.1']))).toBe(true);
    expect(versionsBehind(versions({ version: '2.4.1' }), check(['2.4.1']))).toBe(true); // the CLI is still 2.3.0
    expect(versionsBehind(versions({ version: '2.4.1' }, '2.4.1'), check(['2.4.1']))).toBe(false);
    expect(versionsBehind(versions({ version: '2.2.0', minimum: true }, '2.4.1'), check(['2.4.1']))).toBe(true);
    expect(versionsBehind(versions({ version: '2.3.0' }, null), check(['2.4.1']))).toBe(true);
    expect(versionsBehind(versions(), check([]))).toBe(false);
    expect(versionsBehind(null, check(['2.4.1']))).toBe(false);
  });

  it('offers Update both only when the CLI can update itself and the folder is behind latest', () => {
    expect(updateBothTarget(versions({ version: '2.3.0' }), updatable())).toBe('2.4.1');
    expect(updateBothTarget(versions({ version: '2.2.0', minimum: true }), updatable())).toBe('2.4.1');
    // The folder's skills are of an unknown version: updating them with the CLI is still offered.
    expect(updateBothTarget(versions({ version: null, hasSkills: true }), updatable())).toBe('2.4.1');
    // No skills in the folder, nothing to rewrite there.
    expect(updateBothTarget(versions({ version: null, hasSkills: false }), updatable())).toBeNull();
    // The folder is already at latest: only the CLI row has an action.
    expect(updateBothTarget(versions({ version: '2.4.1' }), updatable())).toBeNull();
    // The CLI is up to date or cannot run its own update: no combined action.
    expect(updateBothTarget(versions({ version: '2.3.0' }, '2.4.1'), updatable())).toBeNull();
    expect(updateBothTarget(versions({ version: '2.3.0' }), updatable({ canUpdate: false }))).toBeNull();
    expect(updateBothTarget(versions({ version: '2.3.0' }), updatable({ updateAvailable: false }))).toBeNull();
    expect(updateBothTarget(versions({ version: '2.3.0' }, null), updatable())).toBeNull();
    expect(updateBothTarget(null, updatable())).toBeNull();
    expect(updateBothTarget(versions({ version: '2.3.0' }), null)).toBeNull();
  });
});
