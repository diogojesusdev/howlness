import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { measureMessages, tokensOfText, type ContextMessage, type ContextSize } from '../cost-split.js';

/**
 * Measures what each PI model call carries, for the cost views (docs/COST-METRICS.md). It must be registered after every
 * extension that changes the context, so it sees what is really sent. It changes nothing.
 */
export interface MeasureHost {
  measured: (size: ContextSize, prompt: { system: string; definitions: Record<string, number> }) => void;
}

/** PI's own tools; every other one that is not an MCP server's is howlness's. */
const PI_TOOLS = new Set(['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls', 'codemode', 'tool_search', 'powershell']);
const sourceOf = (name: string): string => (name.startsWith('mcp__') ? `MCP: ${name.split('__')[1] ?? 'server'}` : PI_TOOLS.has(name) ? 'PI' : 'howlness');

export const measureExtension = (host: MeasureHost) => (pi: ExtensionAPI): void => {
  let known: { key: string; definitions: Record<string, number>; total: number } | null = null;
  pi.on('context', (event, context) => {
    const active = pi.getActiveTools();
    const key = active.join();
    if (known?.key !== key) {
      const wanted = new Set(active);
      const definitions: Record<string, number> = {};
      for (const tool of pi.getAllTools()) {
        if (!wanted.has(tool.name)) continue;
        const source = sourceOf(tool.name);
        definitions[source] = (definitions[source] ?? 0) + tokensOfText(`${tool.name}${tool.description ?? ''}${JSON.stringify(tool.parameters ?? {})}`);
      }
      known = { key, definitions, total: Object.values(definitions).reduce((sum, value) => sum + value, 0) };
    }
    const system = context.getSystemPrompt();
    host.measured(measureMessages(event.messages as unknown as ContextMessage[], system, known.total), { system, definitions: known.definitions });
    return undefined;
  });
};
