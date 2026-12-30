import fs from 'node:fs';
import type { PiUsage } from '../cost-recorder.js';
import path from 'node:path';
import type { ModelInfo } from '@howlness/protocol';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { deepSeekKey, openRouterKey } from '../config.js';
import { piModelsFor, type PiBackend } from '../backends.js';
import { COPILOT_ONLY, PI_UNAVAILABLE } from '../edition.js';
import { paths } from '../paths.js';
import { ensureDir, readJson, writeJson } from '../store.js';
import { startMockProvider, type MockProvider } from './mock.js';

export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export const FAKE_MODEL = process.env.HOWLNESS_FAKE_MODEL === '1';
const MOCK_MODEL_ID = 'mock/mock-coder';
/** The last catalog we built. Small, and it lets the picker work before the SDK loads. */
const modelsCachePath = () => path.join(paths.root(), 'models-cache.json');

/**
 * One ModelRuntime for the whole engine: its catalog and credential resolution
 * are shared by every session. In fake mode a local OpenAI-compatible provider
 * is started so the app works offline.
 *
 * The PI SDK is imported lazily: importing its package entry point costs several
 * seconds (it re-exports the whole CLI and TUI), which used to sit between process
 * start and the engine listening. Boot now schedules `init()` after the HTTP
 * server is reachable; anything that needs a live runtime awaits `whenReady()`.
 */
export class ModelHost {
  runtime: ModelRuntime | null = null;
  error: string | null = null;
  fake = FAKE_MODEL;
  mock: MockProvider | null = null;
  #models: ModelInfo[] = [];
  #ready: Promise<void> | null = null;

  constructor() {
    this.#models = readJson<{ models?: ModelInfo[] }>(modelsCachePath(), {}).models ?? [];
  }

  /** Idempotent: boot schedules it, and a session created during boot awaits the same promise. */
  init(): Promise<void> {
    this.#ready ??= this.#start();
    return this.#ready;
  }

  whenReady(): Promise<void> {
    return this.#ready ?? this.init();
  }

  async #start(): Promise<void> {
    if (COPILOT_ONLY) {
      // The PI packages are not installed: never try to load them.
      this.error = PI_UNAVAILABLE;
      this.#models = [];
      return;
    }
    try {
      await this.#warmUp();
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
      this.runtime = null;
    }
  }

  async #warmUp(): Promise<void> {
    const agentDir = path.join(paths.root(), 'pi-agent');
    ensureDir(agentDir);
    ensureDir(paths.piSessions());
    const modelsPath = path.join(agentDir, 'models.json');
    if (this.fake) {
      this.mock = await startMockProvider();
      const config = {
        providers: {
          mock: {
            name: 'Mock',
            baseUrl: this.mock.baseUrl,
            api: 'openai-completions',
            apiKey: 'mock',
            models: [
              {
                id: 'mock-coder',
                name: 'Mock Coder',
                reasoning: false,
                input: ['text'],
                cost: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1 },
                contextWindow: 128_000,
                maxTokens: 8_192,
              },
              // A second model, so a model switch is possible at all in fake mode: the
              // mid-turn switch dialog cannot otherwise be reached or tested.
              {
                id: 'mock-alt',
                name: 'Mock Alt',
                reasoning: false,
                input: ['text'],
                cost: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1 },
                contextWindow: 200_000,
                maxTokens: 8_192,
              },
            ],
          },
        },
      };
      fs.writeFileSync(modelsPath, JSON.stringify(config, null, 2));
    }
    const { ModelRuntime } = await import('@earendil-works/pi-coding-agent');
    try {
      this.runtime = await ModelRuntime.create({
        authPath: path.join(agentDir, 'auth.json'),
        modelsPath,
        // Boot offline: the bundled catalog plus models.json are enough to start.
        // The network refresh happens in the background after the HTTP server is up,
        // so a slow or blocked catalog endpoint can never delay the app.
        allowModelNetwork: false,
        refreshOnCreate: false,
      });
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
      this.runtime = null;
    }
    await this.refreshCache();
  }

  /** Best-effort catalog refresh; safe to call after the engine is listening. */
  async warmCatalog(): Promise<void> {
    if (this.fake || !this.runtime) return;
    try {
      await this.runtime.refresh();
      await this.refreshCache();
    } catch {
      // offline is fine: the bundled catalog still serves models
    }
  }

  async refreshCache(): Promise<ModelInfo[]> {
    if (!this.runtime) {
      this.#models = [];
      return this.#models;
    }
    const providers = this.fake ? ['mock'] : ['openrouter', 'deepseek'];
    const collected: ModelInfo[] = [];
    for (const provider of providers) {
      try {
        const available = await this.runtime.getAvailable(provider);
        collected.push(...available.map((raw) => toModelInfo(raw as unknown as RawModel)));
      } catch {
        try {
          const staticModels = this.runtime.getAllModels(provider);
          collected.push(...staticModels.map((raw) => toModelInfo(raw as unknown as RawModel)));
        } catch {
          // provider unknown
        }
      }
    }
    this.#models = collected.filter((model) => !!model.id);
    if (this.#models.length > 0) {
      try {
        writeJson(modelsCachePath(), { models: this.#models });
      } catch {
        // a cache we cannot write only costs the picker its head start
      }
    }
    return this.#models;
  }

  /** The catalog as it is right now, without waiting for the SDK. */
  cached(): ModelInfo[] {
    return this.#models;
  }

  /**
   * One backend's slice of the PI catalog: OpenRouter's models under `openrouter/…`, DeepSeek's under `deepseek/…`.
   * The mock provider of fake mode stands in for whichever PI backend asked.
   */
  async listFor(backend: PiBackend): Promise<ModelInfo[]> {
    const all = await this.list();
    return piModelsFor(all, backend, this.fake);
  }

  /** The backend's slice of the catalog as it is right now, without waiting for the SDK. */
  cachedFor(backend: PiBackend): ModelInfo[] {
    return piModelsFor(this.#models, backend, this.fake);
  }

  /** The two PI providers (or the mock provider in fake mode): keeps the catalog small and the product focused. */
  async list(): Promise<ModelInfo[]> {
    await this.whenReady();
    if (this.#models.length === 0 && this.runtime) await this.refreshCache();
    return this.#models;
  }

  find(reference: string | null | undefined): unknown | null {
    if (!this.runtime || !reference) return null;
    const [provider, ...rest] = reference.split('/');
    if (!provider || rest.length === 0) return null;
    const id = rest.join('/');
    return this.runtime.getModel(provider, id) ?? null;
  }

  /**
   * One model call with no tools and no session: a system prompt and one user message in, the answer's text out.
   * Used for app-side writing such as a hand-off summary. Throws when the provider fails or answers with nothing.
   */
  async completeText(
    model: unknown,
    input: { system: string; prompt: string; signal?: AbortSignal; reasoning?: string | null },
  ): Promise<{ text: string; costUsd: number; usage?: PiUsage; ms: number }> {
    const startedAt = Date.now();
    if (!this.runtime) throw new Error('The model runtime is not ready.');
    // An effort only reaches a model that reasons; `off` (or none) leaves the provider's default.
    const reasons = (model as { reasoning?: boolean } | null)?.reasoning === true;
    const reasoning = reasons && input.reasoning && input.reasoning !== 'off' ? input.reasoning : null;
    const answer = await this.runtime.completeSimple(
      model as Parameters<ModelRuntime['completeSimple']>[0],
      { systemPrompt: input.system, messages: [{ role: 'user', content: input.prompt, timestamp: Date.now() }] },
      { signal: input.signal, ...(reasoning ? { reasoning: reasoning as never } : {}) },
    );
    if (answer.stopReason === 'error' || answer.stopReason === 'aborted') {
      throw new Error(answer.errorMessage || `The model call ended with "${answer.stopReason}".`);
    }
    const text = answer.content
      .map((part) => (part.type === 'text' ? part.text : ''))
      .join('')
      .trim();
    if (!text) throw new Error('The model answered with no text.');
    return { text, costUsd: answer.usage?.cost?.total ?? 0, usage: answer.usage as PiUsage | undefined, ms: Date.now() - startedAt };
  }

  defaultModelReference(models: ModelInfo[]): string | null {
    if (this.fake) {
      const mock = models.find((model) => model.provider === 'mock');
      return mock ? `${mock.provider}/${mock.id}` : MOCK_MODEL_ID;
    }
    const preferred = ['anthropic/claude-sonnet-5.5', 'anthropic/claude-sonnet-4.5', 'anthropic/claude-sonnet-4', 'openai/gpt-5', 'google/gemini-2.5-pro'];
    for (const id of preferred) {
      const found = models.find((model) => model.id === id);
      if (found) return `${found.provider}/${found.id}`;
    }
    return models[0] ? `${models[0].provider}/${models[0].id}` : null;
  }

  fakeModelReference(): string {
    return MOCK_MODEL_ID;
  }

  async close(): Promise<void> {
    await this.#ready?.catch(() => undefined);
    await this.mock?.close();
  }
}

interface RawModel {
  id: string;
  name?: string;
  provider: string;
  contextWindow?: number;
  maxTokens?: number;
  reasoning?: boolean;
  thinkingLevelMap?: Record<string, unknown>;
  cost?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
}

function toModelInfo(model: RawModel): ModelInfo {
  const levels = Object.entries(model.thinkingLevelMap ?? {})
    .filter(([, value]) => value !== null)
    .map(([level]) => level);
  return {
    provider: model.provider,
    id: model.id,
    name: model.name ?? model.id,
    contextWindow: model.contextWindow ?? null,
    maxTokens: model.maxTokens ?? null,
    reasoning: !!model.reasoning,
    thinkingLevels: model.reasoning ? (levels.length ? levels : [...THINKING_LEVELS]) : ['off'],
    pricing: model.cost
      ? {
        input: model.cost.input ?? 0,
        output: model.cost.output ?? 0,
        cacheRead: model.cost.cacheRead ?? 0,
        cacheWrite: model.cost.cacheWrite ?? 0,
      }
      : null,
  };
}

export function keyAvailable(): boolean {
  return !!openRouterKey() || !!deepSeekKey();
}

export function ensureKeyEnv(): void {
  const key = openRouterKey();
  if (key && !process.env.OPENROUTER_API_KEY) process.env.OPENROUTER_API_KEY = key;
  const deepKey = deepSeekKey();
  if (deepKey && !process.env.DEEPSEEK_API_KEY) process.env.DEEPSEEK_API_KEY = deepKey;
  if (!fs.existsSync(paths.root())) ensureDir(paths.root());
}
