import { describe, expect, it } from 'vitest';
import {
  effortFromThinking,
  elicitationContent,
  extractText,
  mapElicitation,
  mapModels,
  mapToolName,
  usageFromPrompt,
  versionSupportsQuestions,
} from '../src/copilot/types.js';

describe('Copilot ACP wire mapping', () => {
  it('maps ACP tool kinds to the engine tool vocabulary', () => {
    expect(mapToolName('execute')).toBe('bash');
    expect(mapToolName('edit')).toBe('edit');
    expect(mapToolName('read')).toBe('read');
    expect(mapToolName('search')).toBe('grep');
    expect(mapToolName(undefined)).toBe('tool');
  });

  it('turns tool content into readable text, including diffs', () => {
    expect(extractText([{ type: 'content', content: { type: 'text', text: 'hello' } }])).toBe('hello');
    expect(extractText({ type: 'diff', path: 'a.ts', oldText: 'old', newText: 'new' })).toContain('--- a.ts');
    expect(extractText({ type: 'diff', path: 'a.ts', oldText: 'old', newText: 'new' })).toContain('+ new');
    expect(extractText(undefined)).toBe('');
  });

  it('builds the model catalog with Copilot billing metadata and effort levels', () => {
    const catalog = mapModels(
      {
        availableModels: [
          { modelId: 'fake-fast', name: 'Fake Fast', _meta: { copilotUsage: '0.33x', copilotPriceCategory: 'low', copilotEnablement: 'enabled' } },
          { modelId: 'fake-fast', name: 'Fake Fast duplicate', _meta: { copilotUsage: '1x' } },
          { modelId: 'fake-think', name: 'Fake Think', _meta: { copilotUsage: '1x' } },
        ],
        currentModelId: 'fake-fast',
      },
      [{ id: 'reasoning_effort', options: [{ value: 'low' }, { value: 'high' }] }],
    );
    expect(catalog.currentModelId).toBe('fake-fast');
    expect(catalog.models.map((model) => model.id)).toEqual(['fake-fast', 'fake-think']);
    const fast = catalog.models.find((model) => model.id === 'fake-fast')!;
    expect(fast.provider).toBe('copilot');
    expect(fast.pricing).toBeNull();
    expect(fast.copilotUsage).toBe('0.33x');
    expect(fast.copilotPriceCategory).toBe('low');
    expect(fast.thinkingLevels).toEqual(['low', 'high']);
    expect(fast.reasoning).toBe(true);
  });

  it('reads the prompt usage object, including the cached-token spelling', () => {
    expect(usageFromPrompt({ usage: { inputTokens: 120, outputTokens: 8, cachedReadTokens: 100 } }))
      .toEqual({ input: 120, output: 8, cacheRead: 100, cacheWrite: 0 });
    expect(usageFromPrompt({})).toBeNull();
  });

  it('knows which CLI versions expose structured questions', () => {
    expect(versionSupportsQuestions('GitHub Copilot CLI 1.0.92-3.')).toBe(false);
    expect(versionSupportsQuestions('GitHub Copilot CLI 1.0.115-0.')).toBe(true);
    expect(versionSupportsQuestions('1.0.124')).toBe(true);
    expect(versionSupportsQuestions(null)).toBe(false);
  });

  it('maps a thinking level to a Copilot reasoning effort', () => {
    expect(effortFromThinking('off')).toBe('none');
    expect(effortFromThinking('high')).toBe('high');
    expect(effortFromThinking('bogus')).toBeNull();
  });

  it('renders an elicitation form as a question card and answers within its schema', () => {
    const mapping = mapElicitation({
      sessionId: 's',
      mode: 'form',
      message: 'Which colour should the fake Copilot use?',
      requestedSchema: {
        type: 'object',
        properties: {
          colour: { type: 'string', enum: ['red', 'blue'] },
          note: { type: 'string' },
        },
        required: ['colour'],
      },
    });
    expect(mapping).not.toBeNull();
    expect(mapping!.question).toBe('Which colour should the fake Copilot use?');
    expect(mapping!.choices).toEqual(['red', 'blue']);
    expect(mapping!.allowFreeform).toBe(true);
    expect(elicitationContent(mapping!, 'Blue')).toEqual({ colour: 'blue' });
    // A freeform answer that the required enum cannot express is a decline, not a guess.
    expect(elicitationContent(mapping!, 'chartreuse')).toBeNull();
  });

  it('declines an elicitation it cannot render', () => {
    expect(mapElicitation({ sessionId: 's', mode: 'url', url: 'https://example.com' })).toBeNull();
    expect(mapElicitation({ sessionId: 's', mode: 'form', requestedSchema: {} })).not.toBeNull();
  });
});
