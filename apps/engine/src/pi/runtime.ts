import fs from 'node:fs';
import path from 'node:path';
import type { ModelInfo } from '@howlness/protocol';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { openRouterKey } from '../config.js';
import { paths } from '../paths.js';
import { ensureDir } from '../store.js';
import { startMockProvider, type MockProvider } from './mock.js';

export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export const FAKE_MODEL = process.env.HOWLNESS_FAKE_MODEL === '1';
const MOCK_MODEL_ID = 'mock/mock-coder';

/**
 * One ModelRuntime for the whole engine: its catalog and credential resolution
 * are shared by every session. In fake mode a local OpenAI-compatible provider
 * is started so the app works offline.
 */
export class ModelHost {
  runtime: ModelRuntime | null = null;
  error: string | null = null;
  fake = FAKE_MODEL;
  mock: MockProvider | null = null;
  #models: ModelInfo[] = [];

  async init(): Promise<void> {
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
            ],
          },
        },
      };
      fs.writeFileSync(modelsPath, JSON.stringify(config, null, 2));
    }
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
    const providers = this.fake ? ['mock'] : ['openrouter'];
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
    return this.#models;
  }

  /** OpenRouter only (or the mock provider in fake mode): keeps the catalog small and the product focused. */
  async list(): Promise<ModelInfo[]> {
    if (this.#models.length === 0) await this.refreshCache();
    return this.#models;
  }

  find(reference: string | null | undefined): unknown | null {
    if (!this.runtime || !reference) return null;
    const [provider, ...rest] = reference.split('/');
    if (!provider || rest.length === 0) return null;
    const id = rest.join('/');
    return this.runtime.getModel(provider, id) ?? null;
  }

  defaultModelReference(models: ModelInfo[]): string | null {
    if (this.fake) {
      const mock = models.find((model) => model.provider === 'mock');
      return mock ? `${mock.provider}/${mock.id}` : MOCK_MODEL_ID;
    }
    const preferred = ['anthropic/claude-sonnet-4.5', 'anthropic/claude-sonnet-4', 'openai/gpt-5', 'google/gemini-2.5-pro'];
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
  return !!openRouterKey();
}

export function ensureKeyEnv(): void {
  const key = openRouterKey();
  if (key && !process.env.OPENROUTER_API_KEY) process.env.OPENROUTER_API_KEY = key;
  if (!fs.existsSync(paths.root())) ensureDir(paths.root());
}
