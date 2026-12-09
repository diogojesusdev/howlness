import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { changeDetail } from '../../src/features/openspec/changes.js';
import { readSchema } from '../../src/features/openspec/schema.js';
import { actionEnabled, actionWaitText, composeStagePrompt, stageVariables } from '../../src/features/openspec/stages.js';
import { SUMMARY_STAGE, summaryHash, summaryMarker, summarySources, summaryState } from '../../src/features/openspec/summary.js';
import { copyFixture } from './fixtures.js';

let root = '';
beforeEach(() => {
  root = copyFixture('tdd-store');
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const changeDir = (name: string) => path.join(root, 'openspec', 'changes', name);
const files = (name = 'harden-auth') => changeDetail(root, readSchema(root), name);

describe('summaryHash', () => {
  it('is a short hash that ignores line endings and the order of the files', () => {
    const hash = summaryHash([{ path: 'b.md', text: 'x\r\ny' }, { path: 'a.md', text: '1' }]);
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    expect(summaryHash([{ path: 'a.md', text: '1' }, { path: 'b.md', text: 'x\ny' }])).toBe(hash);
    expect(summaryHash([{ path: 'a.md', text: '1' }, { path: 'b.md', text: 'x\ny!' }])).not.toBe(hash);
    expect(summaryHash([{ path: 'a.md', text: '1' }, { path: 'c.md', text: 'x\ny' }])).not.toBe(hash);
  });

  it('is read back from the marker at the end of a summary', () => {
    expect(summaryMarker('# S\n\n<!--  sources:  ABCDEF0123456789 -->\n')).toBe('abcdef0123456789');
    expect(summaryMarker('<!-- sources: abc -->')).toBeNull();
    expect(summaryMarker('no marker')).toBeNull();
  });
});

describe('summarySources', () => {
  it('reads the change\'s Markdown and YAML, not the summary, plus the main specs its deltas change', async () => {
    fs.writeFileSync(path.join(changeDir('harden-auth'), 'summary.md'), '# Summary\n');
    fs.writeFileSync(path.join(changeDir('harden-auth'), 'notes.txt'), 'notes');
    fs.writeFileSync(path.join(changeDir('harden-auth'), 'data.json'), '{}');
    const change = await files();
    expect(change.documents.map((doc) => doc.name)).toEqual(expect.arrayContaining(['summary.md', 'notes.txt', 'data.json']));
    const sources = summarySources(root, change);
    const paths = sources.map((source) => source.path);
    expect(paths).toEqual(expect.arrayContaining([
      'openspec/changes/harden-auth/proposal.md', 'openspec/changes/harden-auth/tasks.md', 'openspec/changes/harden-auth/specs/auth/spec.md', 'openspec/specs/auth/spec.md',
    ]));
    expect(paths.filter((item) => /summary\.md$|\.txt$|\.json$/.test(item))).toEqual([]);
    expect(paths.at(-1)).toBe('openspec/specs/auth/spec.md');
    expect(sources.at(-1)!.text).toBe(fs.readFileSync(path.join(root, 'openspec', 'specs', 'auth', 'spec.md'), 'utf8'));
  });

  it('leaves out a delta capability that has no main spec yet', async () => {
    const change = await files('add-dark-mode');
    expect(change.deltas.map((delta) => [delta.capability, delta.hasMain])).toEqual([['ui', false]]);
    expect(summarySources(root, change).map((source) => source.path).filter((item) => item.startsWith('openspec/specs/'))).toEqual([]);
  });
});

describe('summaryState', () => {
  it('is missing, then out of date without a marker, fresh with the right one, and out of date after an edit', async () => {
    const before = summaryState(root, await files());
    expect(before).toMatchObject({ path: 'openspec/changes/harden-auth/summary.md', exists: false, stale: false });

    const summary = path.join(changeDir('harden-auth'), 'summary.md');
    fs.writeFileSync(summary, '# Summary\n\nNo marker.\n');
    expect(summaryState(root, await files())).toMatchObject({ exists: true, stale: true, sourceHash: before.sourceHash });

    fs.writeFileSync(summary, `# Summary\n\n<!-- sources: ${before.sourceHash} -->\n`);
    expect(summaryState(root, await files())).toMatchObject({ exists: true, stale: false, sourceHash: before.sourceHash });

    const proposal = path.join(changeDir('harden-auth'), 'proposal.md');
    fs.appendFileSync(proposal, '\nOne more line.\n');
    const after = summaryState(root, await files());
    expect(after.stale).toBe(true);
    expect(after.sourceHash).not.toBe(before.sourceHash);
  });

  it('goes out of date when a main spec its deltas change is edited', async () => {
    const fresh = summaryState(root, await files());
    fs.appendFileSync(path.join(root, 'openspec', 'specs', 'auth', 'spec.md'), '\nEdited.\n');
    expect(summaryState(root, await files()).sourceHash).not.toBe(fresh.sourceHash);
  });
});

describe('the Summary stage', () => {
  it('asks for summary.md ending with the sources marker', () => {
    const vars = { ...stageVariables({ change: null, name: 'harden-auth', branch: 'main' }), 'summary sources': 'abcdef0123456789' };
    const prompt = composeStagePrompt(SUMMARY_STAGE, { skill: { name: 'openspec-human-summary' }, vars });
    expect(prompt).toMatch(/^Use the openspec-human-summary skill for change harden-auth\.\nWrite the human summary of harden-auth/);
    expect(prompt).toContain('openspec/changes/harden-auth/summary.md');
    expect(prompt).toContain('`<!-- sources: abcdef0123456789 -->`');
    // It writes one file in the store: it is not told about the branch.
    expect(prompt).not.toContain('This folder is on branch');
  });

  it('can start once the proposal exists', () => {
    expect(actionEnabled('Summary', { step: 0 }, false, [SUMMARY_STAGE])).toBe(false);
    expect(actionWaitText('Summary', { step: 0 }, [SUMMARY_STAGE])).toBe('needs the proposal first (run Propose)');
    expect(actionEnabled('Summary', { step: 1 }, false, [SUMMARY_STAGE])).toBe(true);
    expect(actionEnabled('Summary', { step: 1 })).toBe(false);
  });
});
