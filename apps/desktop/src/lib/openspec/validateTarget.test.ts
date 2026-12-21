import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validationHeading, validationTarget } from './validateTarget';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('the workspace Validate tab target', () => {
  it('validates the picked change only, active or archived, by its plain name', () => {
    expect(validationTarget('proj-127965')).toEqual({ change: 'proj-127965', hint: null, canRun: true });
    expect(validationTarget('  sprint-127965  ')).toEqual({ change: 'sprint-127965', hint: null, canRun: true });
  });

  it('has nothing to run without a picked change and says to pick one', () => {
    for (const none of [null, undefined, '', '   ']) {
      expect(validationTarget(none)).toEqual({ change: null, hint: 'Pick a change to validate', canRun: false });
    }
  });

  it('heads the panel with the report change, else the picked change, else the placeholder', () => {
    expect(validationHeading({ change: 'sprint-127965' }, 'other-change', 'No change picked')).toBe('sprint-127965');
    expect(validationHeading(null, 'sprint-127965', 'No change picked')).toBe('sprint-127965');
    expect(validationHeading(null, null, 'No change picked')).toBe('No change picked');
    expect(validationHeading({ change: null }, null, 'All changes and specs')).toBe('All changes and specs');
  });

  it('is wired into the workspace tab: the picked change is passed in, run alone, and no pick disables Run again', () => {
    const page = read('../components/ScopePage.svelte');
    expect(page).toContain('<Lazy load={screens.validate} props={{ scopeId: scope.id, change: sourceChangeLabel }} />');
    const tab = read('./OpenSpecValidation.svelte');
    expect(tab).toContain("import { validationTarget } from './validateTarget';");
    expect(tab).toContain('void validate(id, picked);');
    expect(tab).toContain('change={validateTarget.change}');
    expect(tab).toContain('hint={validateTarget.hint}');
    expect(tab).toContain('runDisabled={!validateTarget.canRun}');
    expect(tab).toContain('for the change picked for this workspace (active or archived)');
    expect(tab).not.toContain('every change and spec it holds');
    const panel = read('./ValidationPanel.svelte');
    expect(panel).toContain('disabled={running || runDisabled}');
    expect(panel).toContain('{:else if hint}');
  });
});
