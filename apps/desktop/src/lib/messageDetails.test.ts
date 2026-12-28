import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { APPROVAL_LABELS } from './permissions';
import { contextText, detailRows, NOT_REPORTED } from './messageDetails';

/** A reply whose request settings and usage the panel describes. */
type Reply = Extract<TimelineItem, { kind: 'assistant' }>;

const reply = (extra: Partial<Reply>): Reply => ({ kind: 'assistant', id: 'a1', at: '2026-12-01T00:00:00Z', text: 'done', ...extra });

const value = (rows: ReturnType<typeof detailRows>, label: string) => rows.find((row) => row.label === label)?.value;

describe('the panel under a reply', () => {
  it('names the settings that request ran with, in the words the pickers use', () => {
    const rows = detailRows(reply({
      settings: {
        model: 'openrouter/mock-coder',
        thinking: 'high',
        contextLimit: 64_000,
        mode: 'autopilot',
        presetId: 'default',
        presetName: 'Default',
        skills: ['ui-check', 'java-conventions'],
        approvals: 'safe',
      },
    }));
    expect(value(rows, 'model')).toBe('mock-coder');
    expect(value(rows, 'effort')).toBe('high');
    expect(value(rows, 'context')).toBe('64k tokens');
    expect(value(rows, 'mode')).toBe('autopilot');
    expect(value(rows, 'skills')).toBe('ui-check, java-conventions');
    expect(value(rows, 'permissions')).toBe('Allow reads');
    expect(value(rows, 'agent')).toBe('Default');
  });

  it('reads a Copilot tier and an automatic skills list the way the pickers do', () => {
    const rows = detailRows(reply({
      settings: { model: 'copilot/gpt-5', contextTier: 'long_context', skills: [], presetName: 'Default' },
    }));
    expect(value(rows, 'context')).toBe('long context');
    expect(value(rows, 'skills')).toBe('automatic');
    expect(contextText({ contextTier: null, contextLimit: null })).toBe('model maximum');
    expect(contextText({ contextTier: 'default' })).toBe('default');
  });

  it('says a permission that no session picked comes from Settings', () => {
    const rows = detailRows(reply({ settings: { approvals: null, presetName: 'Default' } }));
    expect(value(rows, 'permissions')).toBe('from Settings');
    expect(APPROVAL_LABELS).toEqual({ all: 'Allow all', auto: 'Auto', safe: 'Allow reads', ask: 'Always ask' });
  });

  it('shows the dollars and tokens the provider reported for that one call', () => {
    const rows = detailRows(reply({ usage: { costUsd: 0.0042, tokensIn: 1200, tokensOut: 340 } }));
    expect(value(rows, 'cost')).toBe('$0.0042');
    expect(value(rows, 'tokens')).toBe('1.2k in · 340 out');
  });

  it('shows AI credits on Copilot, which reports no per-call tokens', () => {
    const rows = detailRows(reply({ usage: { credits: 1.25 } }));
    expect(value(rows, 'cost')).toBe('1.25 credits');
    expect(value(rows, 'tokens')).toBe(NOT_REPORTED);
  });

  it('shows what Copilot auto really served next to what was asked for', () => {
    const served = { models: ['claude-opus-5.5'], efforts: ['medium'], contextWindow: 200_000 };
    const rows = detailRows(reply({ settings: { model: 'copilot/auto', thinking: 'medium', contextLimit: null }, usage: { served } }));
    expect(value(rows, 'model')).toBe('auto → claude opus-5.5');
    expect(value(rows, 'effort')).toBe('medium');
    expect(value(rows, 'context')).toBe('model maximum (200k tokens)');
    const mixed = detailRows(reply({ settings: { model: 'copilot/claude-opus-5.5' }, usage: { served: { models: ['claude-opus-5.5', 'gpt-6-luna'], efforts: ['high'] } } }));
    expect(value(mixed, 'model')).toBe('claude opus-5.5 → claude opus-5.5, gpt-6-luna');
    expect(value(mixed, 'effort')).toBe('high');
    expect(value(mixed, 'context')).toBe('model maximum');
  });

  it('says "not reported" instead of inventing a figure the backend never sent', () => {
    const rows = detailRows(reply({ usage: {} }));
    expect(value(rows, 'cost')).toBe(NOT_REPORTED);
    expect(value(rows, 'tokens')).toBe(NOT_REPORTED);
    expect(value(rows, 'took')).toBe(NOT_REPORTED);
    // A model reported at the item level still names the request when the settings block is absent.
    expect(value(detailRows(reply({ model: 'mock/mock-coder' })), 'settings')).toBe('not recorded for this reply');
  });

  it('names how long the model took when the backend measured it', () => {
    expect(value(detailRows(reply({ durationMs: 9_340 })), 'took')).toBe('9.3s');
    expect(value(detailRows(reply({ durationMs: 12_340 })), 'took')).toBe('12s');
    expect(value(detailRows(reply({ durationMs: 65_000 })), 'took')).toBe('1m 5s');
  });
});
