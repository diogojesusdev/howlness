import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');

describe('the N open count of a pull request line', () => {
  it('opens the triage dialog on a code repo, and the read-only list on the specs store', () => {
    const lines = read('ChangeRepos.svelte').split('\n').filter((line) => line.includes('<PrLine'));
    expect(lines).toHaveLength(3);
    const store = lines.filter((line) => line.includes('label="this folder"'));
    expect(store).toHaveLength(1);
    expect(store[0]).not.toContain('countTriages');
    for (const line of lines.filter((item) => !item.includes('label="this folder"'))) expect(line).toContain('countTriages');
  });

  it('never starts a session from the count, and falls back to the list while another triage is starting', () => {
    const source = read('PrLine.svelte');
    expect(source).toContain('const countOpensTriage = $derived(countTriages && !!entry && !prs.busy);');
    const count = /<button[^\n]*class="os-pr-count"[^\n]*/.exec(source)?.[0] ?? '';
    expect(count).toContain('if (countOpensTriage) showTriage = true; else showAll = true;');
    expect(count).not.toContain('prs.triage');
  });
});
