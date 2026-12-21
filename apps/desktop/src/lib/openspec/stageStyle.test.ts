import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FALLBACK_STAGE_ICON, isJobStage, isOpenSpecStage, MERGED_CHECK_NAME, OPENSPEC_STAGES, stageActionLabel, stageChipClass, stageClass, stageIconName } from './stageStyle';

/** Every stage the app lists: the engine's stages and the extra or shipped ones (checks, environments, runbook, triage). */
const STAGE_NAMES = [
  'Propose', 'Review', 'Open PR', 'Apply', 'Update change', 'E2E Validation', 'Code review', 'Code quality',
  MERGED_CHECK_NAME, 'SonarQube', 'Local env', 'K8s env', 'Runbook', 'PR triage', 'Summary', 'Sync', 'Archive',
];

describe('stage icons', () => {
  it('gives every stage its own icon, distinct from all the others', () => {
    const icons = STAGE_NAMES.map((name) => stageIconName(name));
    expect(icons.every((icon) => icon !== null), `missing icon: ${STAGE_NAMES.filter((_, index) => icons[index] === null).join(', ')}`).toBe(true);
    expect(new Set(icons).size).toBe(STAGE_NAMES.length);
    // The fallback is for custom stages only: no built-in stage may share it.
    expect(icons).not.toContain(FALLBACK_STAGE_ICON);
  });

  it('covers every stage the engine defines', () => {
    const source = readFileSync(new URL('../../../../engine/src/features/openspec/stages.ts', import.meta.url), 'utf8');
    const block = source.match(/export const STAGES[\s\S]*?\n\];/)?.[0] ?? '';
    const names = [...block.matchAll(/name: '([^']+)'/g)].map((match) => match[1]!);
    expect(names.length).toBeGreaterThan(5);
    const missing = names.filter((name) => !STAGE_NAMES.includes(name));
    expect(missing, `the engine has stages with no icon: ${missing.join(', ')}`).toEqual([]);
  });

  it('falls back to one quiet glyph for a custom or unknown stage, and none without a stage', () => {
    expect(stageIconName('Security scan')).toBe(FALLBACK_STAGE_ICON);
    expect(stageIconName('')).toBeNull();
    expect(stageIconName(null)).toBeNull();
    expect(stageIconName(undefined)).toBeNull();
  });
});

describe('stage colours', () => {
  const css = readFileSync(new URL('../theme/workspace.css', import.meta.url), 'utf8');
  const tokens = readFileSync(new URL('../theme/tokens.css', import.meta.url), 'utf8');
  /** The token a stage's class paints it with: `.stage-… { --stage: var(--stage-…); }` in the shared chip rules. */
  const stageToken = (name: string): string | null => {
    const rule = css.match(new RegExp(`\\.${stageClass(name)}\\s*\\{([^}]*)\\}`));
    return rule?.[1]?.match(/--stage:\s*var\((--[a-z0-9-]+)\)/)?.[1] ?? null;
  };

  it('gives every stage its own colour token, defined in tokens.css', () => {
    const used = STAGE_NAMES.map((name) => stageToken(name));
    expect(used.every((token) => token !== null), `missing colour: ${STAGE_NAMES.filter((_, i) => used[i] === null).join(', ')}`).toBe(true);
    expect(new Set(used).size).toBe(STAGE_NAMES.length);
    for (const token of used) expect(tokens, token!).toContain(`${token}:`);
    // A custom or unknown stage takes the neutral stage colour, which no official stage uses.
    expect(tokens).toContain('--stage-custom:');
    expect(used).not.toContain('--stage-custom');
  });

  const hex = (token: string): string => {
    const value = tokens.match(new RegExp(`\\${token}:\\s*(#[0-9a-fA-F]{6});`))?.[1];
    expect(value, `${token} has no hex value`).toBeDefined();
    return value!;
  };
  const rgb = (value: string): number[] => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
  const lum = (color: number[]): number => {
    const v = color.map((c) => { const x = c / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!;
  };
  const contrast = (a: number[], b: number[]): number => {
    const [hi, lo] = lum(a) > lum(b) ? [lum(a), lum(b)] : [lum(b), lum(a)];
    return (hi + 0.05) / (lo + 0.05);
  };
  const mix = (ink: number[], base: number[], share: number): number[] => ink.map((v, i) => v * share + base[i]! * (1 - share));

  it('fills the tag of an official OpenSpec stage only, and leaves every other stage an outline chip', () => {
    // The official set is the OpenSpec CLI's own stages, one list in stageStyle.ts.
    expect(OPENSPEC_STAGES).toEqual(['Propose', 'Review', 'Apply', 'Update change', 'Sync', 'Archive']);
    for (const name of STAGE_NAMES) {
      expect(isOpenSpecStage(name), name).toBe(OPENSPEC_STAGES.includes(name));
      expect(stageChipClass(name), name).toBe(`${stageClass(name)}${isOpenSpecStage(name) ? ' stage-chip-filled' : ''}`);
    }
    // Custom and unknown stages are not official either.
    expect(isOpenSpecStage('Security scan')).toBe(false);
    expect(isOpenSpecStage(null)).toBe(false);
    expect(stageChipClass('Security scan')).toBe('stage-security-scan');
    // The base chip is an outline; only the stage-chip-filled class paints the solid fill.
    for (const selector of ['.ws-stage-tag', '.ws-run-bubble']) {
      const rule = css.match(new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
      expect(rule, selector).toContain('color: var(--stage, var(--stage-custom))');
      expect(rule, selector).toContain('background: transparent');
      expect(css, selector).toContain(`${selector}.stage-chip-filled { background: color-mix(in srgb, var(--stage, var(--stage-custom)) 28%, var(--surface-deep)); }`);
    }
    const overrides = readFileSync(new URL('../theme/overrides.css', import.meta.url), 'utf8');
    expect(overrides).toMatch(/\.ws-checks-row \.ws-run-bubble,[\s\S]*?background: transparent;/);
  });

  it('keeps the stage ink readable on the filled chip (official) and on the panel (every other stage)', () => {
    const filled = css.match(/\.ws-stage-tag\.stage-chip-filled\s*\{([^}]*)\}/)?.[1] ?? '';
    const share = Number(filled.match(/color-mix\(in srgb, var\(--stage, var\(--stage-custom\)\) (\d+)%, var\(--surface-deep\)\)/)?.[1] ?? 0) / 100;
    expect(share).toBeGreaterThan(0);
    const deep = rgb(hex('--surface-deep'));
    const panel = rgb(hex('--surface'));
    for (const name of STAGE_NAMES) {
      const ink = rgb(hex(stageToken(name)!));
      const ratio = isOpenSpecStage(name) ? contrast(ink, mix(ink, deep, share)) : contrast(ink, panel);
      expect(ratio, `${name} contrast`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(rgb(hex('--stage-custom')), panel)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the merged Code Review check and the Code review stage', () => {
  it('differ by a capital letter only, so the merged check gets its own class and icon', () => {
    expect(stageClass('Code review')).toBe('stage-code-review');
    expect(stageClass(MERGED_CHECK_NAME)).not.toBe(stageClass('Code review'));
    expect(stageIconName(MERGED_CHECK_NAME)).not.toBe(stageIconName('Code review'));
  });
});

describe('the E2E Validation check stage', () => {
  it('has its own icon, class and job rule, and is listed before Code review', () => {
    expect(stageIconName('E2E Validation')).toBe('flask');
    expect(stageIconName('Local env')).toBe('laptop');
    expect(stageClass('E2E Validation')).toBe('stage-e2e-validation');
    expect(isJobStage('E2E Validation')).toBe(true);
  });
});

describe('the Summary stage as an action', () => {
  it('reads as the job it does, and keeps its short stored name in tags and settings', () => {
    expect(stageActionLabel('Summary')).toBe('Generate Human Summary');
    expect(stageClass('Summary')).toBe('stage-summary');
    expect(stageActionLabel('Code review')).toBe('Code review');
  });

  it('is drawn with the app\'s sparkles icon', () => {
    expect(stageIconName('Summary')).toBe('sparkles');
  });
});
