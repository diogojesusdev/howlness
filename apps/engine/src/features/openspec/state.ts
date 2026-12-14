import fs from 'node:fs';
import path from 'node:path';
import type { CustomStage, OpenSpecScopeSettings, RepoTarget, ShippedStageInfo } from '@howlness/protocol';
import { paths } from '../../paths.js';
import { readJson, writeJson } from '../../store.js';
import { mergeStages, parseCustomStages, sanitizeCustomStages } from './custom.js';
import { sanitizeChangeRepos, sanitizeRepoTargets } from './repos.js';
import { sanitizeShipped, SHIPPED_STAGE_NAMES, shippedInfos, shippedStageDefs } from './shipped.js';
import { sanitizeStageChoice, sanitizeStageSettings, STAGES, stageByName, type StageDef } from './stages.js';
import { SUMMARY_STAGE } from './summary.js';

/**
 * Per-scope OpenSpec choices, in `<dataDir>/openspec/<scopeId>.json`: the
 * skill chosen per stage ('' = plain session), edited stage prompt templates
 * and the changes the user chose to "Apply anyway". Never inside the scope
 * folder: these are the user's preferences, not the store's content.
 *
 * Since the repo setup became explicit, it also holds the store's code repos
 * (`repos`) and which of them each change targets (`changeRepos`): the only
 * source of truth for what a change works in.
 */

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const MAX_TEMPLATE = 20_000;
const CHANGE_NAME = /^[\w.-]{1,120}$/;
const SCOPE_ID = /^[A-Za-z0-9_-]+$/;

export const emptyScopeSettings = (): OpenSpecScopeSettings => ({
  skills: {}, templates: {}, reviewOverrides: [], checkOrder: [], checkSequential: false, customStages: [], repos: [], changeRepos: {},
});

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
  // Check names are kept as saved: a custom check stage may not be defined right now and come back later.
  const order = Array.isArray(raw.checkOrder) ? raw.checkOrder.filter((item): item is string => typeof item === 'string' && !!item) : [];
  return {
    skills: stringMap(raw.skills, known),
    templates: stringMap(raw.templates, known),
    reviewOverrides: [...new Set(overrides)],
    checkOrder: [...new Set(order)].slice(0, 50),
    checkSequential: raw.checkSequential === true,
    customStages,
    repos: sanitizeRepoTargets(raw.repos),
    changeRepos: sanitizeChangeRepos(raw.changeRepos),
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

  // ---------- code repos (the store's setup step, and each change's picks) ----------

  /** The code repos the store's changes may target (the workspace setup); empty for a plain OpenSpec root. */
  repos(scopeId: string): RepoTarget[] {
    return this.get(scopeId).repos;
  }

  /** Replaces the workspace's repo list (checked: a folder path or a host and `owner/name`, no duplicates). */
  setRepos(scopeId: string, repos: unknown): OpenSpecScopeSettings {
    return this.#save(scopeId, { ...this.get(scopeId), repos: sanitizeRepoTargets(repos) });
  }

  /** The repos a change targets; empty when nobody picked any yet. */
  changeRepos(scopeId: string, change: string): RepoTarget[] {
    return this.get(scopeId).changeRepos[change] ?? [];
  }

  /** Replaces one change's repos (an empty list forgets the change again). */
  setChangeRepos(scopeId: string, change: string, repos: unknown): OpenSpecScopeSettings {
    if (!CHANGE_NAME.test(change)) throw fail(`Invalid change name: ${change}`);
    const current = this.get(scopeId);
    const next = sanitizeRepoTargets(repos);
    const changeRepos = { ...current.changeRepos };
    if (next.length) changeRepos[change] = next;
    else delete changeRepos[change];
    return this.#save(scopeId, { ...current, changeRepos });
  }

  /** Forgets the picks of changes that are no longer in the store (archived changes keep theirs). */
  pruneChangeRepos(scopeId: string, known: Set<string>): void {
    const current = this.get(scopeId);
    const stale = Object.keys(current.changeRepos).filter((change) => !known.has(change));
    if (!stale.length) return;
    const changeRepos = { ...current.changeRepos };
    for (const change of stale) delete changeRepos[change];
    this.#save(scopeId, { ...current, changeRepos });
  }

  /** Applies a settings patch from the UI (only the fields it names). */
  update(scopeId: string, patch: {
    skills?: Record<string, string | null>;
    templates?: Record<string, string | null>;
    checkOrder?: unknown;
    checkSequential?: unknown;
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
    if (patch.checkOrder !== undefined || patch.checkSequential !== undefined) {
      const current = this.get(scopeId);
      const next = sanitizeScopeSettings({
        ...current,
        ...(patch.checkOrder !== undefined ? { checkOrder: patch.checkOrder } : {}),
        ...(patch.checkSequential !== undefined ? { checkSequential: patch.checkSequential } : {}),
      }, this.library().map((stage) => stage.name));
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
