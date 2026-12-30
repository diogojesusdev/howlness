import { describe, expect, it } from 'vitest';
import {
  contextSizesFromConfig,
  effortFromThinking,
  effortsFromConfig,
  elicitationContent,
  extractText,
  mapElicitation,
  mapModels,
  mapToolName,
  parseContextSize,
  planTodos,
  resolvedSelection,
  thinkingFromEffort,
  toolArgs,
  usageFromPrompt,
  versionSupportsQuestions,
  versionSupportsFusionTier,
  windowOf,
} from '../src/copilot/types.js';

describe('Copilot ACP wire mapping', () => {
  it('maps ACP tool kinds to the engine tool vocabulary', () => {
    expect(mapToolName('execute')).toBe('bash');
    expect(mapToolName('edit')).toBe('edit');
    expect(mapToolName('read')).toBe('read');
    expect(mapToolName('search')).toBe('grep');
    expect(mapToolName(undefined)).toBe('tool');
  });

  it('keeps the patch of an apply_patch call, which the CLI sends as bare text', () => {
    const patch = '*** Begin Patch\n*** Update File: a.ts\n@@\n-a\n+b\n*** End Patch\n';
    expect(toolArgs({ rawInput: patch })).toEqual({ patch });
    expect(toolArgs({ rawInput: { path: 'a.ts' } })).toEqual({ path: 'a.ts' });
    expect(toolArgs({ rawInput: undefined })).toEqual({});
  });

  it('gives a file call its path under the name the rules read, and leaves other tools alone', () => {
    expect(toolArgs({ kind: 'edit', rawInput: { fileName: 'C:\\r\\a.ts', diff: 'd' } })).toEqual({ fileName: 'C:\\r\\a.ts', diff: 'd', path: 'C:\\r\\a.ts' });
    expect(toolArgs({ kind: 'read', rawInput: { path: 'a.ts', fileName: 'b.ts' } })).toEqual({ path: 'a.ts', fileName: 'b.ts' });
    expect(toolArgs({ kind: 'other', rawInput: { fileName: 'a.ts' } })).toEqual({ fileName: 'a.ts' });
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

  it('reads the window of each context tier from the names the CLI gives them', () => {
    expect(parseContextSize('200K')).toBe(200_000);
    expect(parseContextSize('936K')).toBe(936_000);
    expect(parseContextSize('1.1M')).toBe(1_100_000);
    expect(parseContextSize('Long · 1M')).toBe(1_000_000);
    expect(parseContextSize('Default')).toBeNull();
    expect(parseContextSize(undefined)).toBeNull();
    const options = [{ id: 'contextTier', options: [{ value: 'default', name: '272K' }, { value: 'long_context', name: '1M' }, { value: 'other', name: '5M' }] }];
    const sizes = contextSizesFromConfig(options);
    expect(sizes).toEqual({ default: 272_000, long_context: 1_000_000 });
    expect(contextSizesFromConfig([{ id: 'reasoning_effort' }])).toEqual({});
    const model = { contextWindow: 272_000, contextSizes: sizes };
    expect(windowOf(model, 'long_context')).toBe(1_000_000);
    expect(windowOf(model, 'default')).toBe(272_000);
    expect(windowOf({ contextWindow: 272_000 }, 'long_context')).toBe(272_000);
    expect(windowOf(null, 'default')).toBeNull();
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

  it('reads the model and effort the CLI reports as current (what auto resolved to)', () => {
    const options = [
      { id: 'model', currentValue: 'claude-sonnet-5' },
      { id: 'reasoning_effort', currentValue: 'none' },
    ];
    expect(resolvedSelection(options)).toEqual({ model: 'claude-sonnet-5', effort: 'none' });
    expect(thinkingFromEffort('none')).toBe('off');
    expect(thinkingFromEffort('xhigh')).toBe('xhigh');
    expect(resolvedSelection([])).toEqual({ model: null, effort: null });
  });

  it('maps a thinking level to a Copilot reasoning effort', () => {
    expect(effortFromThinking('off')).toBe('none');
    expect(effortFromThinking('high')).toBe('high');
    expect(effortFromThinking('bogus')).toBeNull();
  });

  it('exposes Copilot effort choices using app thinking levels', () => {
    const options = [{ id: 'reasoning_effort', options: [{ value: 'none' }, { value: 'high' }] }];
    expect(effortsFromConfig(options)).toEqual(['off', 'high']);
    expect(mapModels({ availableModels: [{ modelId: 'test' }] }, options).models[0]?.thinkingLevels).toEqual(['off', 'high']);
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
        },
        required: ['colour'],
      },
    });
    expect(mapping).not.toBeNull();
    expect(mapping!.fields).toHaveLength(1);
    expect(mapping!.fields[0]).toMatchObject({
      question: 'Which colour should the fake Copilot use?',
      choices: ['red', 'blue'],
      multiple: false,
      recommended: null,
    });
    expect(elicitationContent(mapping!, ['Blue'])).toEqual({ colour: 'blue' });
    // Copilot treats choices as suggestions: an answer outside them is sent as typed, never declined.
    expect(elicitationContent(mapping!, ['chartreuse'])).toEqual({ colour: 'chartreuse' });
  });

  it('asks each field of a form as its own question and answers each field separately', () => {
    const mapping = mapElicitation({
      sessionId: 's',
      mode: 'form',
      message: 'Side chat: a few choices before I write the brief.',
      requestedSchema: {
        type: 'object',
        properties: {
          start: {
            type: 'string',
            title: 'Starting context',
            description: 'What the side chat begins with.',
            oneOf: [
              { const: 'fork', title: 'Copy of the session' },
              { const: 'blank', title: 'Blank chat' },
            ],
            default: 'blank',
          },
          read_only: { type: 'boolean', description: 'Whether it may only read files.', default: false },
          count: { type: 'integer', title: 'How many', default: 2 },
          note: { type: 'string' },
        },
        required: ['start', 'read_only', 'note'],
      },
    });
    expect(mapping!.fields.map((field) => [field.question, field.context ?? null, field.choices, field.recommended])).toEqual([
      ['Starting context', 'Side chat: a few choices before I write the brief.\n\nWhat the side chat begins with.', ['Copy of the session', 'Blank chat'], 1],
      ['Read only', 'Whether it may only read files.', ['Yes', 'No'], 1],
      ['How many', null, ['2'], 0],
      ['Note', null, [], null],
    ]);
    // Each answer lands in its own field; a blank required field gets the agent's default, else an empty value.
    expect(elicitationContent(mapping!, ['Copy of the session', 'Yes', '3', ''])).toEqual({
      start: 'fork',
      read_only: true,
      count: 3,
      note: '',
    });
    expect(elicitationContent(mapping!, ['', '', '2', 'keep it short'])).toEqual({
      start: 'blank',
      read_only: false,
      count: 2,
      note: 'keep it short',
    });
  });

  it('sends a free-text answer to a choice-only question instead of declining it', () => {
    const mapping = mapElicitation({
      sessionId: 's',
      mode: 'form',
      message: 'Which direction should I develop?',
      requestedSchema: {
        type: 'object',
        properties: {
          design: {
            type: 'string',
            oneOf: [
              { const: 'howl-mark', title: '1 — Howl mark (recommended)' },
              { const: 'moon-call', title: '2 — Moon call' },
            ],
          },
        },
      },
    });
    expect(elicitationContent(mapping!, ['2 — Moon call'])).toEqual({ design: 'moon-call' });
    expect(elicitationContent(mapping!, ['do all 3 and show them to me'])).toEqual({ design: 'do all 3 and show them to me' });

    const multi = mapElicitation({
      sessionId: 's',
      requestedSchema: { properties: { platforms: { type: 'array', items: { enum: ['web', 'desktop'] } } } },
    });
    expect(elicitationContent(multi!, ['mobile too'])).toEqual({ platforms: ['mobile too'] });
    // A form with no field has nowhere to put the answer.
    expect(elicitationContent(mapElicitation({ sessionId: 's', requestedSchema: {} })!, ['hello'])).toBeNull();
  });

  it('maps array-of-enum elicitations to multi-select choices and returns schema values', () => {
    const mapping = mapElicitation({
      sessionId: 's',
      mode: 'form',
      message: 'Which platforms should be included?',
      requestedSchema: {
        type: 'object',
        properties: {
          platforms: {
            type: 'array',
            items: {
              type: 'string',
              anyOf: [
                { const: 'web', title: 'Web app' },
                { const: 'desktop', title: 'Desktop app' },
              ],
            },
            default: ['desktop'],
          },
        },
        required: ['platforms'],
      },
    });

    expect(mapping).not.toBeNull();
    expect(mapping!.fields[0]!.choices).toEqual(['Web app', 'Desktop app']);
    expect(mapping!.fields[0]!.multiple).toBe(true);
    expect(mapping!.fields[0]!.recommended).toBe(1);
    expect(elicitationContent(mapping!, ['- Web app\n- Desktop app\n\nInclude tablet too'])).toEqual({
      platforms: ['web', 'desktop', 'Include tablet too'],
    });
    expect(elicitationContent(mapping!, ['Desktop app'])).toEqual({ platforms: ['desktop'] });
    expect(elicitationContent(mapping!, ['Custom platform'])).toEqual({ platforms: ['Custom platform'] });
  });
  it('declines an elicitation it cannot render', () => {
    expect(mapElicitation({ sessionId: 's', mode: 'url', url: 'https://example.com' })).toBeNull();
    expect(mapElicitation({ sessionId: 's', mode: 'form', requestedSchema: {} })).not.toBeNull();
  });
});

describe('planTodos', () => {
  it('turns an ACP plan update into todo items', () => {
    expect(planTodos({
      sessionUpdate: 'plan',
      entries: [
        { content: 'Read the code', priority: 'high', status: 'completed' },
        { content: 'Fix it', priority: 'medium', status: 'in_progress' },
        { content: ' Test it ', status: 'weird' },
        { content: '' },
        null,
      ],
    })).toEqual([
      { content: 'Read the code', status: 'completed' },
      { content: 'Fix it', status: 'in_progress' },
      { content: 'Test it', status: 'pending' },
    ]);
    expect(planTodos({ sessionUpdate: 'plan' })).toBeNull();
  });
});

it('gates Fusion at CLI 1.0.124 and collapses both Auto entries into a tier selector', () => {
  expect(versionSupportsFusionTier(null)).toBe(false);
  expect(versionSupportsFusionTier('1.0.123')).toBe(false);
  expect(versionSupportsFusionTier('1.0.124')).toBe(true);
  expect(versionSupportsFusionTier('1.0.130-15')).toBe(true);
  const raw = { currentModelId: 'auto', availableModels: [{ modelId: 'auto' }, { modelId: 'auto' }] };
  expect(mapModels(raw, []).models).toMatchObject([{ id: 'auto', reasoning: false }]);
  expect(mapModels(raw, [], [], 'high')).toMatchObject({
    currentModelId: 'fusion',
    models: [{ id: 'fusion', name: 'Copilot Fusion', reasoning: true, thinkingLevels: ['standard', 'high', 'max'] }],
  });
});
