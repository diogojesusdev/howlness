import fs from 'node:fs';
import path from 'node:path';
import { canonicalStageName, scopeStageSettingsFor, setScopeStageSettings, type BackendId, type DeployMode, type DeployWorkflowChoice, type CustomStage, type OpenSpecScopeSettings, type OpenSpecSettings, type OpenSpecStageSettings, type RelatedPr, type RepoTarget, type Settings, type ShippedStageInfo } from '@howlness/protocol';
import { paths } from '../../paths.js';
import { readJson, writeJson } from '../../store.js';
import { mergeStages, parseCustomStages, sanitizeCustomStages } from './custom.js';
import { sanitizeRelatedPrs } from './related-prs.js';
import { repoTargetKey, sanitizeChangeRepos, sanitizeRepoTargets } from './repos.js';
import { sanitizeShipped, SHIPPED_STAGE_NAMES, shippedInfos, shippedStageDefs } from './shipped.js';
import { canonicalCheckName, sanitizeStageChoice, sanitizeStageSettings, stageByName, type StageDef } from './stages.js';
import { SUMMARY_STAGE } from './summary.js';

/**
 * Per-scope OpenSpec choices, in `<dataDir>/openspec/<scopeId>.json`: which
 * changes the user chose to "Apply anyway", the check order, the workspace's
 * own stage model choices and the per-change manual deploy marks. The stage
 * prompts, skills, custom stages, shipped stage switches and the per-repo
 * deploy preferences are app-wide and live in `settings.json` → `openspec`.
 *
 * Since the repo setup became explicit, this also holds which code repos each change targets (`changeRepos`, and
 * `agentRepos` for the ones an agent added): the only source of truth for what a change works in.
 */

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const MAX_TEMPLATE = 20_000;
const CHANGE_NAME = /^[\w.-]{1,120}$/;
const SCOPE_ID = /^[A-Za-z0-9_-]+$/;

/** The part of the core settings store the OpenSpec state needs. */
export interface OpenSpecGlobalSettings {
  get(): Settings;
  save(patch: Partial<Settings>): unknown;
}

export const emptyScopeSettings = (): OpenSpecScopeSettings => ({
  reviewOverrides: [], checkOrder: [], changeRepos: {}, agentRepos: {},
});

/** The per-scope lists of repo keys an agent added; only well-named changes, no empty lists. */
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

/** Manual deploy marks: per change, by repo target key, the pushed head time (ms) marked deployed. */
function sanitizeManualDeploys(value: unknown): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [change, marks] of Object.entries(value as Record<string, unknown>)) {
    if (!CHANGE_NAME.test(change) || !marks || typeof marks !== 'object' || Array.isArray(marks)) continue;
    const kept: Record<string, number> = {};
    for (const [key, at] of Object.entries(marks as Record<string, unknown>)) {
      if (key.length <= 400 && typeof at === 'number' && Number.isSafeInteger(at) && at > 0) kept[key] = at;
    }
    if (Object.keys(kept).length) out[change] = kept;
  }
  return out;
}

/** The remembered manual-deploy workflow per repo target key: its path or id, and the last inputs given. */
export function sanitizeDeployWorkflows(value: unknown): Record<string, DeployWorkflowChoice> {
  const out: Record<string, DeployWorkflowChoice> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, choice] of Object.entries(value as Record<string, unknown>)) {
    if (key.length > 400 || !/^(folder|repo):.+/.test(key) || !choice || typeof choice !== 'object' || Array.isArray(choice)) continue;
    const { workflow, inputs } = choice as Record<string, unknown>;
    if (typeof workflow !== 'string' || !workflow || workflow.length > 300) continue;
    const values: Record<string, string> = {};
    if (inputs && typeof inputs === 'object' && !Array.isArray(inputs)) {
      for (const [name, input] of Object.entries(inputs as Record<string, unknown>)) {
        if (name.length <= 120 && (typeof input === 'string' || typeof input === 'number' || typeof input === 'boolean')) values[name] = String(input);
      }
    }
    out[key] = { workflow, inputs: values };
  }
  return out;
}

/** The manual-deploy workflows earlier versions stored per change (`{ change: { key: choice } }`), flattened by target key. */
function legacyDeployWorkflows(value: unknown): Record<string, DeployWorkflowChoice> {
  const out: Record<string, DeployWorkflowChoice> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [change, choices] of Object.entries(value as Record<string, unknown>)) {
    if (!CHANGE_NAME.test(change) || !choices || typeof choices !== 'object' || Array.isArray(choices)) continue;
    Object.assign(out, sanitizeDeployWorkflows(choices));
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

/** The deploy modes picked per repo target key: only target keys with 'push' or 'manual'. */
export function sanitizeDeployModes(value: unknown): Record<string, DeployMode> {
  const out: Record<string, DeployMode> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, mode] of Object.entries(value as Record<string, unknown>)) {
    if ((mode === 'push' || mode === 'manual') && /^(folder|repo):.+/.test(key)) out[key] = mode;
  }
  return out;
}

/** A string map whose keys are known stage names, cleaned of anything else (a stage's old name counts for its current one). */
const stringMap = (value: unknown, known: Set<string>): Record<string, string> => {
  const out: Record<string, string> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  const entries = Object.entries(value as Record<string, unknown>);
  const saved = new Set(entries.map(([key]) => key));
  for (const [rawKey, item] of entries) {
    const key = canonicalStageName(rawKey);
    if (rawKey !== key && saved.has(key)) continue;
    if (typeof item === 'string' && known.has(key)) out[key] = item;
  }
  return out;
};

/**
 * Drops everything the per-scope file no longer owns and anything that is not the
 * right shape, so a hand-edited file cannot break the tab.
 */
export function sanitizeScopeSettings(value: unknown): OpenSpecScopeSettings {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof OpenSpecScopeSettings, unknown>>;
  const overrides = Array.isArray(raw.reviewOverrides) ? raw.reviewOverrides.filter((item): item is string => typeof item === 'string' && !!item) : [];
  const stageSettings = sanitizeStageSettings(raw.stageSettings);
  const stageSettingsByBackend: Partial<Record<BackendId, OpenSpecStageSettings>> = {};
  const rawByBackend = raw.stageSettingsByBackend;
  if (rawByBackend && typeof rawByBackend === 'object' && !Array.isArray(rawByBackend)) {
    for (const backend of ['openrouter', 'deepseek', 'copilot'] as const) {
      if (Object.prototype.hasOwnProperty.call(rawByBackend, backend)) {
        stageSettingsByBackend[backend] = sanitizeStageSettings((rawByBackend as Record<string, unknown>)[backend]);
      }
    }
  }
  // Files written before repos became per-change hold the workspace list under `repos`.
  const legacy = sanitizeRepoTargets(raw.legacyRepos ?? (raw as Record<string, unknown>).repos);
  // Check names are kept as saved: a custom check stage may not be defined right now and come back later.
  // The merged check kept its place when it was renamed: an order saved under the old name now holds the new one.
  const order = Array.isArray(raw.checkOrder) ? raw.checkOrder.filter((item): item is string => typeof item === 'string' && !!item).map(canonicalCheckName) : [];
  const relatedPrs = sanitizeRelatedPrs(raw.relatedPrs);
  const manualDeploys = sanitizeManualDeploys(raw.manualDeploys);
  // The deploy preferences (`deployModes`, `deployWorkflows`, the older `deployOnPush`) are app-wide now: the
  // migration in `OpenSpecState` moves them out of these files, and they are not part of the live scope state.
  return {
    reviewOverrides: [...new Set(overrides)],
    checkOrder: [...new Set(order)].slice(0, 50),
    ...(legacy.length ? { legacyRepos: legacy } : {}),
    changeRepos: sanitizeChangeRepos(raw.changeRepos),
    agentRepos: sanitizeAgentRepos(raw.agentRepos),
    ...(Object.keys(manualDeploys).length ? { manualDeploys } : {}),
    ...(Object.keys(relatedPrs).length ? { relatedPrs } : {}),
    ...(Object.keys(stageSettings).length ? { stageSettings } : {}),
    ...(Object.keys(stageSettingsByBackend).length ? { stageSettingsByBackend } : {}),
  };
}

export class OpenSpecState {
  #dir: () => string;
  #settings: OpenSpecGlobalSettings | null;
  /** The global configuration of a state with no settings store (tests): never written anywhere. */
  #memory: OpenSpecSettings = {};
  #cache = new Map<string, OpenSpecScopeSettings>();

  constructor(options: { dir?: () => string; settings?: OpenSpecGlobalSettings } = {}) {
    this.#dir = options.dir ?? (() => path.join(paths.root(), 'openspec'));
    this.#settings = options.settings ?? null;
    // Deploy preferences leave the scope files first, before the stage migration rewrites any of those files.
    this.#migrateLegacyDeploy();
    this.#migrateLegacyConfig();
  }

  #global(): OpenSpecSettings {
    return this.#settings?.get().openspec ?? this.#memory;
  }

  #saveGlobal(next: OpenSpecSettings): void {
    if (this.#settings) this.#settings.save({ openspec: next });
    else this.#memory = next;
  }

  /** The per-scope files, oldest mtime first so the most recently written one wins when two carry the same key. */
  #scopeFiles(): { dir: string; files: string[] } {
    let dir = '';
    try {
      dir = this.#dir();
    } catch {
      dir = '';
    }
    let files: string[] = [];
    try {
      files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith('.json')) : [];
    } catch {
      files = [];
    }
    files.sort((a, b) => {
      try {
        return fs.statSync(path.join(dir, a)).mtimeMs - fs.statSync(path.join(dir, b)).mtimeMs;
      } catch {
        return 0;
      }
    });
    return { dir, files };
  }

  /**
   * One-time move of the deploy preferences out of the per-scope files into the app-wide settings: the repo's deploy
   * mode and, when manual, its chosen workflow and last inputs now belong to the repo rather than to one workspace.
   * Old files flagged repos on deploy-on-push (`deployOnPush`), or carried a manual workflow or deploy mark (clearly
   * manual); those keep that mode unless the repo had an explicit one. Marks itself done by writing the two global
   * maps, even when there was nothing to move, and strips the moved keys from the scope files.
   */
  #migrateLegacyDeploy(): void {
    if (!this.#settings) return;
    const current = this.#settings.get().openspec ?? {};
    if (current.deployModes !== undefined && current.deployWorkflows !== undefined) return;
    const modes: Record<string, DeployMode> = { ...sanitizeDeployModes(current.deployModes) };
    const workflows: Record<string, DeployWorkflowChoice> = { ...sanitizeDeployWorkflows(current.deployWorkflows) };
    const { dir, files } = this.#scopeFiles();
    for (const file of files) {
      const raw = readJson<Record<string, unknown> | null>(path.join(dir, file), null);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const picked = sanitizeDeployModes(raw.deployModes);
      const legacyPush = sanitizeDeployOnPush(raw.deployOnPush);
      const choices = legacyDeployWorkflows(raw.deployWorkflows);
      const marks = sanitizeManualDeploys(raw.manualDeploys);
      const manualKeys = new Set([...Object.keys(choices), ...Object.values(marks).flatMap((entry) => Object.keys(entry))]);
      for (const key of manualKeys) if (/^(folder|repo):.+/.test(key) && !(key in picked) && !legacyPush[key]) picked[key] = 'manual';
      for (const key of Object.keys(legacyPush)) if (!(key in picked)) picked[key] = 'push';
      Object.assign(modes, picked);
      Object.assign(workflows, choices);
    }
    this.#saveGlobal({ ...current, deployModes: modes, deployWorkflows: workflows });
    for (const file of files) {
      const raw = readJson<Record<string, unknown> | null>(path.join(dir, file), null);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      if (!('deployModes' in raw) && !('deployOnPush' in raw) && !('deployWorkflows' in raw)) continue;
      // Only the moved keys go: the stage migration may still have to read the rest of this file.
      const { deployModes: _modes, deployOnPush: _push, deployWorkflows: _workflows, ...rest } = raw;
      try {
        writeJson(path.join(dir, file), rest);
      } catch {
        // The copied values are in the settings already; a read-only file just keeps its old keys.
      }
    }
  }

  /**
   * One-time move of the old per-folder stage choices (templates, skills, custom
   * stages, shipped switches) into the app-wide settings. A folder's value wins
   * over another's when both set the same stage: the file touched most recently
   * speaks for the user's latest intent. Marks itself done by writing the three
   * new maps, even when there was nothing to move.
   */
  #migrateLegacyConfig(): void {
    if (!this.#settings) return;
    const current = this.#settings.get().openspec ?? {};
    if (current.templates !== undefined && current.skills !== undefined && current.shippedStages !== undefined) return;
    const templates: Record<string, string> = { ...(current.templates ?? {}) };
    const skills: Record<string, string> = { ...(current.skills ?? {}) };
    const shipped: Record<string, boolean> = sanitizeShipped(current.shippedStages);
    const custom = sanitizeCustomStages(current.customStages);
    let dir = '';
    try {
      dir = this.#dir();
    } catch {
      dir = '';
    }
    let files: string[] = [];
    try {
      files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith('.json')) : [];
    } catch {
      files = [];
    }
    // Oldest first, so the most recently written folder file is the one that stays.
    files.sort((a, b) => {
      try {
        return fs.statSync(path.join(dir, a)).mtimeMs - fs.statSync(path.join(dir, b)).mtimeMs;
      } catch {
        return 0;
      }
    });
    for (const file of files) {
      const raw = readJson<Record<string, unknown> | null>(path.join(dir, file), null);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      if (raw.templates && typeof raw.templates === 'object') {
        for (const [name, value] of Object.entries(raw.templates as Record<string, unknown>)) {
          if (typeof value === 'string' && value.length <= MAX_TEMPLATE) templates[name] = value;
        }
      }
      if (raw.skills && typeof raw.skills === 'object') {
        for (const [name, value] of Object.entries(raw.skills as Record<string, unknown>)) {
          if (typeof value === 'string') skills[name] = value;
        }
      }
      if (raw.shippedStages && typeof raw.shippedStages === 'object') {
        for (const [name, value] of Object.entries(sanitizeShipped(raw.shippedStages))) shipped[name] = value;
      }
      if (Array.isArray(raw.customStages)) {
        for (const stage of sanitizeCustomStages(raw.customStages)) {
          const at = custom.findIndex((item) => item.name.toLowerCase() === stage.name.toLowerCase());
          if (at >= 0) custom[at] = stage;
          else custom.push(stage);
        }
      }
    }
    this.#saveGlobal({
      ...current,
      templates,
      skills,
      shippedStages: shipped,
      ...(custom.length || current.customStages !== undefined ? { customStages: custom } : {}),
    });
    // The folder files no longer own those keys: rewrite only the ones that still carry one.
    for (const file of files) {
      const raw = readJson<Record<string, unknown> | null>(path.join(dir, file), null);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      if (!('templates' in raw) && !('skills' in raw) && !('customStages' in raw) && !('shippedStages' in raw)) continue;
      try {
        writeJson(path.join(dir, file), sanitizeScopeSettings(raw));
      } catch {
        // The copied values are in the settings already; a read-only file just keeps its old keys.
      }
    }
  }

  /** The custom stages the app has (valid ones only): every folder can run them. */
  library(): CustomStage[] {
    return sanitizeCustomStages(this.#global().customStages);
  }

  /** Every stage an OpenSpec workspace can run: built-ins, Summary, global custom stages and the shipped stages turned on. */
  stages(_scopeId?: string): StageDef[] {
    const custom = this.library();
    const shipped = shippedStageDefs({ shippedStages: sanitizeShipped(this.#global().shippedStages) }, custom.map((stage) => stage.name));
    return mergeStages(custom, [], [SUMMARY_STAGE, ...shipped]);
  }

  /** Every stage any folder may run, shipped ones included: what the global stage settings list. */
  globalStages(): StageDef[] {
    const custom = this.library();
    const all = Object.fromEntries(SHIPPED_STAGE_NAMES.map((name) => [name, true]));
    const shipped = shippedStageDefs({ shippedStages: all }, custom.map((stage) => stage.name));
    return mergeStages(custom, [], [SUMMARY_STAGE, ...shipped]);
  }

  /** The shipped stages (SonarQube, Local env, K8s env) with their on/off state. */
  shipped(_scopeId?: string): ShippedStageInfo[] {
    return shippedInfos({ shippedStages: sanitizeShipped(this.#global().shippedStages) }, this.library().map((stage) => stage.name));
  }

  /** Turns a shipped stage on or off for every OpenSpec workspace. */
  setShipped(name: unknown, enabled: unknown): void {
    if (typeof name !== 'string' || !SHIPPED_STAGE_NAMES.includes(name)) throw fail(`Unknown shipped stage: ${String(name)}`, 404);
    if (typeof enabled !== 'boolean') throw fail('enabled must be true or false');
    this.#saveGlobal({ ...this.#global(), shippedStages: { ...sanitizeShipped(this.#global().shippedStages), [name]: enabled } });
  }

  /** Replaces the app-wide custom stages (validated; throws 400 on the first invalid one). */
  setCustomStages(stages: unknown): void {
    this.#saveGlobal({ ...this.#global(), customStages: parseCustomStages(stages) });
  }

  /** The prompt-template overrides, by stage name; only stages that exist now. */
  templates(): Record<string, string> {
    return this.#stringConfig('templates', MAX_TEMPLATE);
  }

  /** The chosen skill per stage; '' means a plain session. */
  skills(): Record<string, string> {
    return this.#stringConfig('skills');
  }

  #stringConfig(key: 'templates' | 'skills', max = Infinity): Record<string, string> {
    const raw = this.#global()[key];
    const known = new Set(this.stages().map((stage) => stage.name));
    const value = stringMap(raw, known);
    if (max !== Infinity) for (const name of Object.keys(value)) if (value[name]!.length > max) delete value[name];
    return value;
  }

  #file(scopeId: string): string {
    if (!SCOPE_ID.test(scopeId)) throw fail('Invalid scope id');
    return path.join(this.#dir(), `${scopeId}.json`);
  }

  get(scopeId: string): OpenSpecScopeSettings {
    const cached = this.#cache.get(scopeId);
    if (cached) return cached;
    const value = sanitizeScopeSettings(readJson<unknown>(this.#file(scopeId), null));
    this.#cache.set(scopeId, value);
    return value;
  }

  #save(scopeId: string, value: OpenSpecScopeSettings): OpenSpecScopeSettings {
    this.#cache.set(scopeId, value);
    writeJson(this.#file(scopeId), value);
    return value;
  }

  /** A stage's skill choice: a name, '' for a plain session. */
  setSkill(stage: string, skill: string | null): void {
    requireStage(stage, this.stages());
    const skills = { ...this.skills() };
    if (skill === null) delete skills[stage];
    else skills[stage] = skill.trim();
    this.#saveGlobal({ ...this.#global(), skills });
  }

  #defaultBackend(): BackendId {
    return this.#settings?.get().backend ?? 'openrouter';
  }

  /** A stage's own model, effort and context for this workspace and backend, or null to inherit the global choice again. */
  setStageSettings(scopeId: string, changes: Record<string, unknown>, backend: BackendId = this.#defaultBackend()): OpenSpecScopeSettings {
    const current = this.get(scopeId);
    const next = { ...scopeStageSettingsFor(current, backend) };
    for (const [stage, value] of Object.entries(changes)) {
      const choice = sanitizeStageChoice(value);
      if (choice) {
        requireStage(stage, this.stages());
        next[stage] = choice;
      } else delete next[stage];
    }
    return this.#save(scopeId, setScopeStageSettings(current, backend, next));
  }

  /** An edited prompt template, or null to reset to the default. */
  setTemplate(stage: string, template: string | null): void {
    requireStage(stage, this.stages());
    if (template !== null && template.length > MAX_TEMPLATE) throw fail('The template is too long');
    const templates = { ...this.templates() };
    if (template === null || !template.trim()) delete templates[stage];
    else templates[stage] = template;
    this.#saveGlobal({ ...this.#global(), templates });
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

  /** The deploy mode picked per repo target, app-wide; a target with no entry has not been chosen yet. */
  deployModes(): Record<string, DeployMode> {
    return sanitizeDeployModes(this.#global().deployModes);
  }

  /** Sets a repo target's deploy mode ('push' or 'manual') for every workspace and change, or clears it with null. */
  setDeployMode(target: RepoTarget, mode: DeployMode | null): void {
    const key = repoTargetKey(target);
    const modes = { ...this.deployModes() };
    if (mode === 'push' || mode === 'manual') modes[key] = mode;
    else delete modes[key];
    this.#saveGlobal({ ...this.#global(), deployModes: modes });
  }

  /** The manual deploy marks of one change, by repo target key: the pushed head time (ms) each mark covers. */
  manualDeploys(scopeId: string, change: string): Record<string, number> {
    return this.get(scopeId).manualDeploys?.[change] ?? {};
  }

  /** Records (or clears) that a repo of one change was manually deployed at `headAt` (the pushed head it covers). */
  setManualDeploy(scopeId: string, change: string, target: RepoTarget, headAt: number | null, deployed: boolean): OpenSpecScopeSettings {
    if (!CHANGE_NAME.test(change)) throw fail(`Invalid change name: ${change}`);
    const key = repoTargetKey(target);
    const current = this.get(scopeId);
    const { manualDeploys: old, ...rest } = current;
    const all = { ...(old ?? {}) };
    const marks = { ...(all[change] ?? {}) };
    if (deployed) {
      if (typeof headAt !== 'number' || !Number.isSafeInteger(headAt) || headAt <= 0) {
        throw fail('There is no pushed commit to mark as deployed: commit and push the branch first.', 409);
      }
      marks[key] = headAt;
    } else delete marks[key];
    if (Object.keys(marks).length) all[change] = marks;
    else delete all[change];
    return this.#save(scopeId, { ...rest, ...(Object.keys(all).length ? { manualDeploys: all } : {}) });
  }

  /** The manual-deploy workflow remembered per repo target, app-wide (its path or id, and the last inputs given). */
  deployWorkflows(): Record<string, DeployWorkflowChoice> {
    return sanitizeDeployWorkflows(this.#global().deployWorkflows);
  }

  /** Remembers (or clears) the workflow and inputs a repo deploys with manually, for every workspace and change. */
  setDeployWorkflow(target: RepoTarget, choice: DeployWorkflowChoice | null): void {
    const key = repoTargetKey(target);
    const choices = { ...this.deployWorkflows() };
    const clean = choice ? sanitizeDeployWorkflows({ [key]: choice })[key] : null;
    if (clean) choices[key] = clean;
    else delete choices[key];
    this.#saveGlobal({ ...this.#global(), deployWorkflows: choices });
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

  /** Applies a settings patch from the workspace UI (only the fields it names). */
  update(scopeId: string, patch: { checkOrder?: unknown; stageSettings?: unknown; backend?: unknown }): OpenSpecScopeSettings {
    const backend: BackendId = patch.backend === 'openrouter' || patch.backend === 'deepseek' || patch.backend === 'copilot'
      ? patch.backend
      : this.#defaultBackend();
    if (patch.stageSettings && typeof patch.stageSettings === 'object' && !Array.isArray(patch.stageSettings)) {
      this.setStageSettings(scopeId, patch.stageSettings as Record<string, unknown>, backend);
    }
    if (patch.checkOrder !== undefined) {
      const next = sanitizeScopeSettings({ ...this.get(scopeId), checkOrder: patch.checkOrder });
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

const requireStage = (stage: string, stages: StageDef[]) => {
  if (!stageByName(stage, stages)) throw fail(`Unknown stage: ${stage}`);
};
