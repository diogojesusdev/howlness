import fs from 'node:fs';
import path from 'node:path';
import type { CustomStage, OpenSpecScopeSettings, RelatedPr, RepoTarget, ShippedStageInfo } from '@howlness/protocol';
import { paths } from '../../paths.js';
import { readJson, writeJson } from '../../store.js';
import { mergeStages, parseCustomStages, sanitizeCustomStages } from './custom.js';
import { sanitizeRelatedPrs } from './related-prs.js';
import { repoTargetKey, sanitizeChangeRepos, sanitizeRepoTargets } from './repos.js';
import { sanitizeShipped, SHIPPED_STAGE_NAMES, shippedInfos, shippedStageDefs } from './shipped.js';
import { canonicalCheckName, sanitizeStageChoice, sanitizeStageSettings, STAGES, stageByName, type StageDef } from './stages.js';
import { SUMMARY_STAGE } from './summary.js';

/**
 * Per-scope OpenSpec choices, in `<dataDir>/openspec/<scopeId>.json`: the
 * skill chosen per stage ('' = plain session), edited stage prompt templates
 * and the changes the user chose to "Apply anyway". Never inside the scope
 * folder: these are the user's preferences, not the store's content.
 *
 * Since the repo setup became explicit, it also holds which code repos each change targets (`changeRepos`, and
 * `agentRepos` for the ones an agent added): the only source of truth for what a change works in.
 */

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const MAX_TEMPLATE = 20_000;
const CHANGE_NAME = /^[\w.-]{1,120}$/;
const SCOPE_ID = /^[A-Za-z0-9_-]+$/;

export const emptyScopeSettings = (): OpenSpecScopeSettings => ({
  skills: {}, templates: {}, reviewOverrides: [], checkOrder: [], customStages: [], changeRepos: {}, agentRepos: {},
});

/** The per-change lists of repo keys an agent added; only well-named changes, no empty lists. */
function sanitizeAgentRepos(value: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [change, list] of Object.entries(value as Record<string, unknown>)) {
    if (!CHANGE_NAME.test(change) || !Array.isArray(list)) continue;
    const keys = [...new Set(list.filter((item): item is string => typeof item === 'string' && !!item))].slice(0, 30);
    if (keys.length) out[change] = keys;
  }
  return out;
}

/** Repos flagged as deploying on push, by target key: only target keys with a true value. */
function sanitizeDeployOnPush(value: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, flag] of Object.entries(value as Record<string, unknown>)) {
    if (flag === true && /^(folder|repo):.+/.test(key)) out[key] = true;
  }
  return out;
}

const stringMap = (value: unknown, known: Set<string>): Record<string, string> => {
  const out: Record<string, string> = {};
  if (!value || typeof value !== 'object') return out;
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'string' && known.has(key)) out[key] = item;
  }
  return out;
};

/**
 * Drops unknown stages and anything that is not a string, so a hand-edited
 * file cannot break the tab. Known stages: the built-ins, the Summary, the
 * file's own custom stages and `library` (the names of the settings' custom stages).
 */
export function sanitizeScopeSettings(value: unknown, library: string[] = []): OpenSpecScopeSettings {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof OpenSpecScopeSettings, unknown>>;
  const customStages = sanitizeCustomStages(raw.customStages);
  const known = new Set([...STAGES.map((stage) => stage.name), SUMMARY_STAGE.name, ...SHIPPED_STAGE_NAMES, ...library, ...customStages.map((stage) => stage.name)]);
  const overrides = Array.isArray(raw.reviewOverrides) ? raw.reviewOverrides.filter((item): item is string => typeof item === 'string' && !!item) : [];
  const shipped = sanitizeShipped(raw.shippedStages);
  const stageSettings = sanitizeStageSettings(raw.stageSettings);
  // Files written before repos became per-change hold the workspace list under `repos`.
  const legacy = sanitizeRepoTargets(raw.legacyRepos ?? (raw as Record<string, unknown>).repos);
  // Check names are kept as saved: a custom check stage may not be defined right now and come back later.
  // The merged check kept its place when it was renamed: an order saved under the old name now holds the new one.
  const order = Array.isArray(raw.checkOrder) ? raw.checkOrder.filter((item): item is string => typeof item === 'string' && !!item).map(canonicalCheckName) : [];
  const relatedPrs = sanitizeRelatedPrs(raw.relatedPrs);
  const deployOnPush = sanitizeDeployOnPush(raw.deployOnPush);
  return {
    skills: stringMap(raw.skills, known),
    templates: stringMap(raw.templates, known),
    reviewOverrides: [...new Set(overrides)],
    checkOrder: [...new Set(order)].slice(0, 50),
    customStages,
    ...(legacy.length ? { legacyRepos: legacy } : {}),
    changeRepos: sanitizeChangeRepos(raw.changeRepos),
    agentRepos: sanitizeAgentRepos(raw.agentRepos),
    ...(Object.keys(deployOnPush).length ? { deployOnPush } : {}),
    ...(Object.keys(relatedPrs).length ? { relatedPrs } : {}),
    // Only when the user chose something, so settings saved before Phase 5.4 read back the same.
    ...(Object.keys(shipped).length ? { shippedStages: shipped } : {}),
    ...(Object.keys(stageSettings).length ? { stageSettings } : {}),
  };
}

const requireStage = (stage: string, stages: StageDef[]) => {
  if (!stageByName(stage, stages)) throw fail(`Unknown stage: ${stage}`);
};

export class OpenSpecState {
  #dir: () => string;
  #library: () => unknown;
  #cache = new Map<string, OpenSpecScopeSettings>();

  /** `library`: the custom stages of the settings (`settings.openspec.customStages`, unchecked). */
  constructor(options: { dir?: () => string; library?: () => unknown } = {}) {
    this.#dir = options.dir ?? (() => path.join(paths.root(), 'openspec'));
    this.#library = options.library ?? (() => []);
  }

  /** The custom stages of every folder, valid ones only. */
  library(): CustomStage[] {
    return sanitizeCustomStages(this.#library());
  }

  /** Every stage this folder can run: built-ins, the Summary, the shipped stages it turned on, the library's custom stages and its own. */
  stages(scopeId: string): StageDef[] {
    const settings = this.get(scopeId);
    const library = this.library();
    const shipped = shippedStageDefs(settings, [...library, ...settings.customStages].map((stage) => stage.name));
    return mergeStages(library, settings.customStages, [SUMMARY_STAGE, ...shipped]);
  }

  /** Every stage any folder may run, shipped ones included: what the global stage settings list. */
  globalStages(): StageDef[] {
    const library = this.library();
    const all = Object.fromEntries(SHIPPED_STAGE_NAMES.map((name) => [name, true]));
    const shipped = shippedStageDefs({ ...emptyScopeSettings(), shippedStages: all }, library.map((stage) => stage.name));
    return mergeStages(library, [], [SUMMARY_STAGE, ...shipped]);
  }

  /** The shipped stages (SonarQube) with their state in this folder. */
  shipped(scopeId: string): ShippedStageInfo[] {
    const settings = this.get(scopeId);
    return shippedInfos(settings, [...this.library(), ...settings.customStages].map((stage) => stage.name));
  }

  /** Turns a shipped stage on or off in this folder. */
  setShipped(scopeId: string, name: unknown, enabled: unknown): OpenSpecScopeSettings {
    if (typeof name !== 'string' || !SHIPPED_STAGE_NAMES.includes(name)) throw fail(`Unknown shipped stage: ${String(name)}`, 404);
    if (typeof enabled !== 'boolean') throw fail('enabled must be true or false');
    const current = this.get(scopeId);
    return this.#save(scopeId, { ...current, shippedStages: { ...current.shippedStages, [name]: enabled } });
  }

  /** Replaces the folder's own custom stages (validated; throws 400 on the first invalid one). */
  setCustomStages(scopeId: string, stages: unknown): OpenSpecScopeSettings {
    const customStages = parseCustomStages(stages);
    return this.#save(scopeId, { ...this.get(scopeId), customStages });
  }

  #file(scopeId: string): string {
    if (!SCOPE_ID.test(scopeId)) throw fail('Invalid scope id');
    return path.join(this.#dir(), `${scopeId}.json`);
  }

  get(scopeId: string): OpenSpecScopeSettings {
    const cached = this.#cache.get(scopeId);
    if (cached) return cached;
    const value = sanitizeScopeSettings(readJson<unknown>(this.#file(scopeId), null), this.library().map((stage) => stage.name));
    this.#cache.set(scopeId, value);
    return value;
  }

  #save(scopeId: string, value: OpenSpecScopeSettings): OpenSpecScopeSettings {
    this.#cache.set(scopeId, value);
    writeJson(this.#file(scopeId), value);
    return value;
  }

  /** The skill for a stage: a name, '' for a plain session, or null to go back to automatic. */
  setSkill(scopeId: string, stage: string, skill: string | null): OpenSpecScopeSettings {
    requireStage(stage, this.stages(scopeId));
    const current = this.get(scopeId);
    const skills = { ...current.skills };
    if (skill === null) delete skills[stage];
    else skills[stage] = skill.trim();
    return this.#save(scopeId, { ...current, skills });
  }

  /** A stage's own model, effort and context for this workspace, or null to inherit the global choice again. */
  setStageSettings(scopeId: string, changes: Record<string, unknown>): OpenSpecScopeSettings {
    const current = this.get(scopeId);
    const next = { ...current.stageSettings };
    for (const [stage, value] of Object.entries(changes)) {
      const choice = sanitizeStageChoice(value);
      if (choice) {
        requireStage(stage, this.stages(scopeId));
        next[stage] = choice;
      } else delete next[stage];
    }
    const { stageSettings: _old, ...rest } = current;
    return this.#save(scopeId, { ...rest, ...(Object.keys(next).length ? { stageSettings: next } : {}) });
  }

  /** An edited prompt template, or null to reset to the default. */
  setTemplate(scopeId: string, stage: string, template: string | null): OpenSpecScopeSettings {
    requireStage(stage, this.stages(scopeId));
    if (template !== null && template.length > MAX_TEMPLATE) throw fail('The template is too long');
    const current = this.get(scopeId);
    const templates = { ...current.templates };
    if (template === null || !template.trim()) delete templates[stage];
    else templates[stage] = template;
    return this.#save(scopeId, { ...current, templates });
  }

  setReviewOverride(scopeId: string, change: string, on: boolean): OpenSpecScopeSettings {
    const current = this.get(scopeId);
    const set = new Set(current.reviewOverrides);
    if (on) set.add(change);
    else set.delete(change);
    return this.#save(scopeId, { ...current, reviewOverrides: [...set] });
  }

  // ---------- code repos (each change's own picks) ----------

  /** The repos a change targets; empty when nobody picked any yet. */
  changeRepos(scopeId: string, change: string): RepoTarget[] {
    return this.get(scopeId).changeRepos[change] ?? [];
  }

  /** Every repo any change of the store targets, without duplicates. */
  allChangeRepos(scopeId: string): RepoTarget[] {
    return sanitizeRepoTargets(Object.values(this.get(scopeId).changeRepos).flat());
  }

  /** The keys (`repoTargetKey`) of the repos of a change that an agent added. */
  agentRepos(scopeId: string, change: string): string[] {
    return this.get(scopeId).agentRepos[change] ?? [];
  }

  /**
   * Replaces one change's repos (an empty list forgets the change again). `agentKeys` are the ones an agent added; the
   * stored list of them is cut down to the repos that are still picked.
   */
  setChangeRepos(scopeId: string, change: string, repos: unknown, agentKeys: string[] = []): OpenSpecScopeSettings {
    if (!CHANGE_NAME.test(change)) throw fail(`Invalid change name: ${change}`);
    const current = this.get(scopeId);
    const next = sanitizeRepoTargets(repos);
    const changeRepos = { ...current.changeRepos };
    const agentRepos = { ...current.agentRepos };
    if (next.length) changeRepos[change] = next;
    else delete changeRepos[change];
    const kept = new Set(next.map(repoTargetKey));
    const agent = agentKeys.filter((key) => kept.has(key));
    if (agent.length) agentRepos[change] = agent;
    else delete agentRepos[change];
    return this.#save(scopeId, { ...current, changeRepos, agentRepos });
  }

  /** The repos of this workspace that deploy to their feature environment on push, by target key. */
  deployOnPush(scopeId: string): Record<string, boolean> {
    return this.get(scopeId).deployOnPush ?? {};
  }

  /** Marks (or unmarks) a repo target as deploying on push: remembered for every change of this workspace. */
  setDeployOnPush(scopeId: string, target: RepoTarget, on: boolean): OpenSpecScopeSettings {
    const key = repoTargetKey(target);
    const current = this.get(scopeId);
    const { deployOnPush: old, ...rest } = current;
    const flags = { ...(old ?? {}) };
    if (on) flags[key] = true;
    else delete flags[key];
    return this.#save(scopeId, { ...rest, ...(Object.keys(flags).length ? { deployOnPush: flags } : {}) });
  }

  /** The other pull requests a change tracks (the sidebar's Related PRs). */
  relatedPrs(scopeId: string, change: string): RelatedPr[] {
    return this.get(scopeId).relatedPrs?.[change] ?? [];
  }

  /** Replaces one change's tracked pull requests (an empty list forgets the change again). */
  setRelatedPrs(scopeId: string, change: string, prs: unknown): OpenSpecScopeSettings {
    if (!CHANGE_NAME.test(change)) throw fail(`Invalid change name: ${change}`);
    const current = this.get(scopeId);
    const { relatedPrs: old, ...rest } = current;
    const next = { ...old };
    const refs = sanitizeRelatedPrs({ [change]: prs })[change];
    if (refs) next[change] = refs;
    else delete next[change];
    return this.#save(scopeId, { ...rest, ...(Object.keys(next).length ? { relatedPrs: next } : {}) });
  }

  /**
   * Forgets the picks of changes that are no longer in the store (archived changes keep theirs). Also the one-time
   * move of the old workspace-wide list: each change that has no picks of its own gets that list, then it is dropped.
   */
  pruneChangeRepos(scopeId: string, known: Set<string>): void {
    const current = this.get(scopeId);
    const changeRepos = { ...current.changeRepos };
    const agentRepos = { ...current.agentRepos };
    const stale = Object.keys(changeRepos).filter((change) => !known.has(change));
    const { relatedPrs: related, ...withoutRelated } = current;
    const relatedKept = Object.fromEntries(Object.entries(related ?? {}).filter(([change]) => known.has(change)));
    const relatedStale = Object.keys(related ?? {}).length !== Object.keys(relatedKept).length;
    for (const change of stale) {
      delete changeRepos[change];
      delete agentRepos[change];
    }
    const { legacyRepos, ...rest } = withoutRelated;
    if (legacyRepos?.length) {
      for (const change of known) if (!changeRepos[change] && CHANGE_NAME.test(change)) changeRepos[change] = legacyRepos;
    }
    if (!stale.length && !legacyRepos && !relatedStale) return;
    this.#save(scopeId, { ...rest, changeRepos, agentRepos, ...(Object.keys(relatedKept).length ? { relatedPrs: relatedKept } : {}) });
  }

  /** Applies a settings patch from the UI (only the fields it names). */
  update(scopeId: string, patch: {
    skills?: Record<string, string | null>;
    templates?: Record<string, string | null>;
    checkOrder?: unknown;
    customStages?: unknown;
    stageSettings?: unknown;
  }): OpenSpecScopeSettings {
    // Custom stages first: a template or skill in the same patch may be for a stage it adds.
    if (patch.customStages !== undefined) this.setCustomStages(scopeId, patch.customStages);
    if (patch.stageSettings && typeof patch.stageSettings === 'object' && !Array.isArray(patch.stageSettings)) {
      this.setStageSettings(scopeId, patch.stageSettings as Record<string, unknown>);
    }
    for (const [stage, skill] of Object.entries(patch.skills ?? {})) this.setSkill(scopeId, stage, typeof skill === 'string' ? skill : null);
    for (const [stage, template] of Object.entries(patch.templates ?? {})) this.setTemplate(scopeId, stage, typeof template === 'string' ? template : null);
    if (patch.checkOrder !== undefined) {
      const next = sanitizeScopeSettings({ ...this.get(scopeId), checkOrder: patch.checkOrder }, this.library().map((stage) => stage.name));
      this.#save(scopeId, next);
    }
    return this.get(scopeId);
  }

  /** The scope was removed: its choices go with it. */
  remove(scopeId: string): void {
    this.#cache.delete(scopeId);
    try {
      fs.rmSync(this.#file(scopeId), { force: true });
    } catch {
      // nothing saved
    }
  }
}
