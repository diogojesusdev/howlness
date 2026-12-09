import fs from 'node:fs';
import path from 'node:path';
import type { OpenSpecScopeSettings } from '@howlness/protocol';
import { paths } from '../../paths.js';
import { readJson, writeJson } from '../../store.js';
import { stageByName } from './stages.js';

/**
 * Per-scope OpenSpec choices, in `<dataDir>/openspec/<scopeId>.json`: the
 * skill chosen per stage ('' = plain session), edited stage prompt templates
 * and the changes the user chose to "Apply anyway". Never inside the scope
 * folder: these are the user's preferences, not the store's content.
 */

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const MAX_TEMPLATE = 20_000;
const SCOPE_ID = /^[A-Za-z0-9_-]+$/;

export const emptyScopeSettings = (): OpenSpecScopeSettings => ({ skills: {}, templates: {}, reviewOverrides: [], checkOrder: [], checkSequential: false });

const stringMap = (value: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (!value || typeof value !== 'object') return out;
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'string' && stageByName(key)) out[key] = item;
  }
  return out;
};

/** Drops unknown stages and anything that is not a string, so a hand-edited file cannot break the tab. */
export function sanitizeScopeSettings(value: unknown): OpenSpecScopeSettings {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof OpenSpecScopeSettings, unknown>>;
  const overrides = Array.isArray(raw.reviewOverrides) ? raw.reviewOverrides.filter((item): item is string => typeof item === 'string' && !!item) : [];
  // Check names are kept as saved: a custom check stage may not be defined right now and come back later.
  const order = Array.isArray(raw.checkOrder) ? raw.checkOrder.filter((item): item is string => typeof item === 'string' && !!item) : [];
  return {
    skills: stringMap(raw.skills),
    templates: stringMap(raw.templates),
    reviewOverrides: [...new Set(overrides)],
    checkOrder: [...new Set(order)].slice(0, 50),
    checkSequential: raw.checkSequential === true,
  };
}

const requireStage = (stage: string) => {
  if (!stageByName(stage)) throw fail(`Unknown stage: ${stage}`);
};

export class OpenSpecState {
  #dir: () => string;
  #cache = new Map<string, OpenSpecScopeSettings>();

  constructor(options: { dir?: () => string } = {}) {
    this.#dir = options.dir ?? (() => path.join(paths.root(), 'openspec'));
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

  /** The skill for a stage: a name, '' for a plain session, or null to go back to automatic. */
  setSkill(scopeId: string, stage: string, skill: string | null): OpenSpecScopeSettings {
    requireStage(stage);
    const current = this.get(scopeId);
    const skills = { ...current.skills };
    if (skill === null) delete skills[stage];
    else skills[stage] = skill.trim();
    return this.#save(scopeId, { ...current, skills });
  }

  /** An edited prompt template, or null to reset to the default. */
  setTemplate(scopeId: string, stage: string, template: string | null): OpenSpecScopeSettings {
    requireStage(stage);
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

  /** Applies a settings patch from the UI (only the fields it names). */
  update(scopeId: string, patch: {
    skills?: Record<string, string | null>;
    templates?: Record<string, string | null>;
    checkOrder?: unknown;
    checkSequential?: unknown;
  }): OpenSpecScopeSettings {
    for (const [stage, skill] of Object.entries(patch.skills ?? {})) this.setSkill(scopeId, stage, typeof skill === 'string' ? skill : null);
    for (const [stage, template] of Object.entries(patch.templates ?? {})) this.setTemplate(scopeId, stage, typeof template === 'string' ? template : null);
    if (patch.checkOrder !== undefined || patch.checkSequential !== undefined) {
      const current = this.get(scopeId);
      const next = sanitizeScopeSettings({
        ...current,
        ...(patch.checkOrder !== undefined ? { checkOrder: patch.checkOrder } : {}),
        ...(patch.checkSequential !== undefined ? { checkSequential: patch.checkSequential } : {}),
      });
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
