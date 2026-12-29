import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MY_NOTES_QUOTE, QUOTE_LIMIT, QUOTE_NOTE_LIMIT, QUOTE_TRUNCATED, clearlyMatches, messageQuote, readQuotes, extractRefs, fuzzyScore, mapRefs, parsePrompt, parseQuote, plainPrompt, quoteRef, refFallbackLabel, refToken, serializePrompt, type PromptRef } from '@howlness/protocol';
import { insideFolder, MAX_DRAFT_ATTACHMENTS, parseDraftAttachments, quotesPrompt, referenceTable, resolveRefs, suggestRefs, withReferenceTable, type RefSources } from '../src/references.js';

describe('reference tokens', () => {
  it('writes and reads every kind, and the text between them stays exactly as typed', () => {
    const text = `Fix ${refToken({ kind: 'file', id: 'src/a.ts' })} and look at ${refToken({ kind: 'att', id: '2' })}.\n  Then ${refToken({ kind: 'branch', id: 'feat/x' })}`;
    const segments = parsePrompt(text);
    expect(segments.map((segment) => (segment.type === 'text' ? segment.text : segment.ref))).toEqual([
      'Fix ', { kind: 'file', id: 'src/a.ts' }, ' and look at ', { kind: 'att', id: '2' }, '.\n  Then ', { kind: 'branch', id: 'feat/x' },
    ]);
    expect(serializePrompt(segments)).toBe(text);
  });

  it('round-trips ids with closing brackets, backslashes and spaces', () => {
    for (const id of ['a⟧b', 'back\\slash', 'dir/with space/x.ts', '⟧⟧', '\\⟧\\', 'x:y']) {
      const token = refToken({ kind: 'file', id });
      expect(parsePrompt(`before ${token} after`).filter((segment) => segment.type === 'ref').map((segment) => segment.type === 'ref' && segment.ref.id)).toEqual([id]);
    }
  });

  it('leaves anything that is not a valid token as plain text', () => {
    for (const text of ['⟦nonsense:x⟧', '⟦file:⟧', '⟦file:no end', '⟦FILE:a⟧', 'plain ⟦ text ⟧', '[file:a]', '⟦file:a\nb⟧']) {
      expect(parsePrompt(text)).toEqual([{ type: 'text', text }]);
    }
  });

  it('lists each reference once, in order, and renumbers attachments', () => {
    const text = `${refToken({ kind: 'att', id: '1' })} ${refToken({ kind: 'file', id: 'a' })} ${refToken({ kind: 'att', id: '1' })} ${refToken({ kind: 'att', id: '3' })}`;
    expect(extractRefs(text)).toEqual([{ kind: 'att', id: '1' }, { kind: 'file', id: 'a' }, { kind: 'att', id: '3' }]);
    // A swap happens at once: 1 to 3 and 3 to 1, not 1 to 3 to 1.
    const swapped = mapRefs(text, (ref) => (ref.kind === 'att' ? { kind: 'att', id: ref.id === '1' ? '3' : '1' } : null));
    expect(extractRefs(swapped)).toEqual([{ kind: 'att', id: '3' }, { kind: 'file', id: 'a' }, { kind: 'att', id: '1' }]);
  });

  it('keeps a multi-line quote in one token and gives it back unchanged', () => {
    const quote = { author: 'agent' as const, source: 'msg_12', text: 'First line\n\n  indented \\ back⟧slash\nlast' };
    const ref = quoteRef(quote);
    const token = refToken(ref);
    expect(token).not.toContain('\n');
    const parsed = parsePrompt(`before ${token} after`);
    expect(parsed).toHaveLength(3);
    const back = parsed[1]!.type === 'ref' ? parseQuote(parsed[1]!.ref.id) : null;
    expect(back).toEqual(quote);
    expect(serializePrompt(parsed)).toBe(`before ${token} after`);
    expect(parseQuote('plain text without a head')).toEqual({ author: 'agent', text: 'plain text without a head' });
  });

  it('cuts a long quote with a visible marker', () => {
    const ref = quoteRef({ author: 'you', text: 'x'.repeat(QUOTE_LIMIT + 500) });
    const text = parseQuote(ref.id).text;
    expect(text.endsWith(QUOTE_TRUNCATED)).toBe(true);
    expect(text.length).toBeLessThan(QUOTE_LIMIT + 20);
  });

  it('shows the agent each quote once, as a > block, under a [quote N] marker', async () => {
    const one = refToken(quoteRef({ author: 'agent', text: 'Use the cache.\nIt is faster.' }));
    const two = refToken(quoteRef({ author: 'you', text: 'Make it so' }));
    const out = await withReferenceTable(`Why ${one}? Also ${two}, and again ${one}.`, fake(os.tmpdir()));
    expect(out).toContain('Why [quote 1]? Also [quote 2], and again [quote 1].');
    expect(out).not.toContain('⟦quote');
    expect(out).toContain('- [quote 1] · quote · written by you, the agent, earlier in this conversation:\n  > Use the cache.\n  > It is faster.');
    expect(out).toContain('written by you, the user');
    expect(out).toContain('  > Make it so');
    expect(out.match(/Use the cache/g)).toHaveLength(1);
    // Long quotes are capped in the table too, with the marker.
    const huge = refToken(quoteRef({ author: 'agent', text: 'y'.repeat(QUOTE_LIMIT * 4) }));
    const capped = await withReferenceTable(huge, fake(os.tmpdir()));
    expect(capped).toContain(QUOTE_TRUNCATED);
    expect(capped.length).toBeLessThan(QUOTE_LIMIT + 1500);
    expect(plainPrompt(`see ${one}`)).toBe('see “Use the cache. It is faster.”');
  });

  it('writes a prompt the way a title or a one-line preview should read it', () => {
    expect(plainPrompt(`fix ${refToken({ kind: 'file', id: 'src/a.ts' })} per ${refToken({ kind: 'att', id: '2' })}`)).toBe('fix a.ts per #2');
    expect(plainPrompt('no references')).toBe('no references');
  });

  it('names a reference sensibly before anything is known about it', () => {
    expect(refFallbackLabel({ kind: 'file', id: 'src/deep/a.ts' })).toBe('a.ts');
    expect(refFallbackLabel({ kind: 'att', id: '4' })).toBe('#4');
    expect(refFallbackLabel({ kind: 'commit', id: 'abcdef0123' })).toBe('abcdef0');
    expect(refFallbackLabel({ kind: 'step', id: 'add-login/2.1' })).toBe('2.1');
    expect(refFallbackLabel({ kind: 'diff', id: 'working' })).toBe('working changes');
  });
});

describe('fuzzy matching', () => {
  it('ranks a prefix above a word start above a scattered match, and rejects a miss', () => {
    const prefix = fuzzyScore('comp', 'composer.ts')!;
    const word = fuzzyScore('comp', 'lib/composer.ts')!;
    const inside = fuzzyScore('comp', 'xcomposer.ts')!;
    const scattered = fuzzyScore('cmps', 'composer.ts')!;
    expect(prefix).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(inside);
    expect(inside).toBeGreaterThan(scattered);
    expect(fuzzyScore('zzz', 'composer.ts')).toBeNull();
    expect(fuzzyScore('', 'anything')).toBe(0);
  });

  it('only suggests quietly for a word of three letters or more that starts the name', () => {
    expect(clearlyMatches('com', 'composer.ts')).toBe(true);
    expect(clearlyMatches('co', 'composer.ts')).toBe(false);
    expect(clearlyMatches('ser', 'composer.ts')).toBe(false);
    expect(clearlyMatches('composer.ts', 'composer.ts')).toBe(false);
  });
});

function fake(cwd: string, over: Partial<RefSources> = {}): RefSources {
  return {
    cwd,
    attachments: () => [
      { id: 'att_a', number: 1, name: 'shot.png', kind: 'image', mime: 'image/png', size: 2048 },
      { id: 'att_b', number: 2, name: 'spec.pdf', kind: 'document', mime: 'application/pdf', size: 5 * 1024 * 1024 },
      { id: 'att_c', number: 3, name: 'other.png', kind: 'image', mime: 'image/png', size: 10 },
    ],
    sessions: () => [{ id: 's1', title: 'Fix the parser', state: 'idle', scope: 'howlness' }],
    workspaces: () => [{ id: 'f-1', label: 'howlness', path: '/repo' }],
    artifacts: () => [{ id: 'ar1', title: 'Migration plan', kind: 'markdown', size: 100 }],
    agents: () => [{ id: 'reviewer', name: 'Reviewer', description: 'Reviews a change' }],
    skills: () => [{ name: 'playwright', description: 'Drives a browser' }],
    models: () => [{ id: 'openrouter/gpt-x', name: 'GPT X', detail: 'reasoning · 200k context' }],
    secrets: () => [{ name: 'GITHUB_TOKEN', updatedAt: '2026-12-19T00:00:00.000Z' }, { name: 'SHARED_KEY', updatedAt: '2026-12-18T00:00:00.000Z', shared: true }],
    searchFiles: (query) => (query.includes('app') ? [{ path: 'src/app.ts', dir: false, size: 10 }, { path: 'src/apps', dir: true, size: 0 }] : []),
    git: {
      branches: async () => ['main', 'feat/login'],
      currentBranch: async () => 'feat/login',
      defaultBranch: async () => 'main',
      commits: async () => [{ hash: 'abcdef0123456789', subject: 'Add login', author: 'Ann', date: '2026-12-13' }],
      commit: async (hash) => (hash.startsWith('abcdef0') ? { hash: 'abcdef0123456789', subject: 'Add login', author: 'Ann', date: '2026-12-13' } : null),
      changed: async () => 3,
    },
    openspec: {
      changes: () => ['add-login'],
      specs: () => ['auth'],
      steps: (change) => (change === 'add-login' ? [{ id: '1.1', text: 'Write the form', done: true }, { id: '2.1', text: '2.1 Wire the API', done: false }] : null),
    },
    ...over,
  };
}

describe('resolving references', () => {
  const dirs: string[] = [];
  const tmp = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-refs-'));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('resolves what exists and marks what is gone as broken, with the reason', async () => {
    const cwd = tmp();
    fs.mkdirSync(path.join(cwd, 'src'));
    fs.writeFileSync(path.join(cwd, 'src', 'a.ts'), 'x'.repeat(1500));
    const refs: PromptRef[] = [
      { kind: 'file', id: 'src/a.ts' }, { kind: 'file', id: 'src/gone.ts' }, { kind: 'file', id: 'src' }, { kind: 'folder', id: 'src' },
      { kind: 'file', id: '../outside.txt' }, { kind: 'att', id: '2' }, { kind: 'att', id: '9' },
      { kind: 'session', id: 's1' }, { kind: 'session', id: 'nope' }, { kind: 'branch', id: 'main' }, { kind: 'branch', id: 'zzz' },
      { kind: 'commit', id: 'abcdef0' }, { kind: 'commit', id: '1234567' }, { kind: 'diff', id: 'working' }, { kind: 'diff', id: 'branch' },
      { kind: 'change', id: 'add-login' }, { kind: 'change', id: 'old' }, { kind: 'spec', id: 'auth' }, { kind: 'step', id: 'add-login/2.1' }, { kind: 'step', id: 'add-login/9.9' },
      { kind: 'artifact', id: 'ar1' }, { kind: 'artifact', id: 'deleted' }, { kind: 'workspace', id: 'f-1' }, { kind: 'workspace', id: 'f-2' },
    ];
    const infos = await resolveRefs(refs, fake(cwd));
    const state = infos.map((info) => `${info.ref.kind}:${info.ref.id}=${info.ok ? 'ok' : 'broken'}`);
    expect(state).toEqual([
      'file:src/a.ts=ok', 'file:src/gone.ts=broken', 'file:src=broken', 'folder:src=ok', 'file:../outside.txt=broken', 'att:2=ok', 'att:9=broken',
      'session:s1=ok', 'session:nope=broken', 'branch:main=ok', 'branch:zzz=broken', 'commit:abcdef0=ok', 'commit:1234567=broken', 'diff:working=ok', 'diff:branch=ok',
      'change:add-login=ok', 'change:old=broken', 'spec:auth=ok', 'step:add-login/2.1=ok', 'step:add-login/9.9=broken',
      'artifact:ar1=ok', 'artifact:deleted=broken', 'workspace:f-1=ok', 'workspace:f-2=broken',
    ]);
    expect(infos[0]!.detail).toBe('src/a.ts · 1.5 KB');
    expect(infos[4]!.problem).toContain('outside the session folder');
    expect(infos[5]).toMatchObject({ label: 'file #2', attachment: { name: 'spec.pdf', number: 2 } });
    expect(infos[5]!.detail).toBe('spec.pdf · application/pdf · 5.0 MB');
    expect(infos[18]!.detail).toBe('add-login step 2.1: 2.1 Wire the API (open)');
    expect(infos[18]!.label).toBe('2.1 Wire the API');
  });

  it('resolves a session of another workspace or an archived one when the lookup knows it', async () => {
    const sources = fake(tmp(), { session: (id) => (id === 'far' ? { id: 'far', title: 'Old chat', state: 'archived', scope: 'other' } : null) });
    const [far, none] = await resolveRefs([{ kind: 'session', id: 'far' }, { kind: 'session', id: 'nope' }], sources);
    expect(far).toMatchObject({ ok: true, label: 'Old chat', detail: 'session in other · archived' });
    expect(none!.ok).toBe(false);
  });

  it('resolves agents, skills and models, and tells the agent how to use them', async () => {
    const sources = fake(tmp());
    const infos = await resolveRefs([
      { kind: 'agent', id: 'reviewer' }, { kind: 'agent', id: 'ghost' }, { kind: 'skill', id: 'playwright' }, { kind: 'skill', id: 'ghost' },
      { kind: 'model', id: 'openrouter/gpt-x' }, { kind: 'model', id: 'nope/none' },
    ], sources);
    expect(infos.map((info) => info.ok)).toEqual([true, false, true, false, true, false]);
    expect(infos[0]!.detail).toContain('preset');
    expect(infos[2]!.detail).toContain('skills');
    expect(infos[4]!.detail).toContain('model');
    const out = await withReferenceTable('delegate to ' + refToken({ kind: 'agent', id: 'reviewer' }), sources);
    expect(out).toContain('An agent, skill or model reference does not start anything');
  });

  it('resolves a workspace secret by name with a usage hint and never its value', async () => {
    const sources = fake(tmp());
    const infos = await resolveRefs([{ kind: 'secret', id: 'GITHUB_TOKEN' }, { kind: 'secret', id: 'SHARED_KEY' }, { kind: 'secret', id: 'GONE_KEY' }], sources);
    expect(infos.map((info) => info.ok)).toEqual([true, true, false]);
    expect(infos[0]).toMatchObject({ label: 'GITHUB_TOKEN' });
    expect(infos[0]!.detail).toContain('$GITHUB_TOKEN');
    expect(infos[0]!.detail).toContain('this workspace');
    expect(infos[0]!.detail).toContain('never shown');
    expect(infos[1]!.detail).toContain('shared by every workspace');
    expect(infos[2]!.problem).toBe('there is no such secret in this workspace');
    const out = await withReferenceTable('use ' + refToken({ kind: 'secret', id: 'GITHUB_TOKEN' }), sources);
    expect(out).toContain('- ⟦secret:GITHUB_TOKEN⟧ · secret · secret `GITHUB_TOKEN`');
    expect(out).toContain('$GITHUB_TOKEN');
  });

  it('keeps a path inside the folder', () => {
    const cwd = tmp();
    expect(insideFolder(cwd, 'a/b.ts')).toBe(path.join(cwd, 'a', 'b.ts'));
    expect(insideFolder(cwd, '../x')).toBeNull();
    expect(insideFolder(cwd, path.resolve(cwd, '..', 'x'))).toBeNull();
  });

  it('writes the table under the prompt: attachment numbers, which picture, broken lines; and nothing for a plain prompt', async () => {
    const cwd = tmp();
    const sources = fake(cwd);
    expect(await withReferenceTable('just text', sources)).toBe('just text');
    const text = `bullet one ${refToken({ kind: 'att', id: '3' })}, bullet two ${refToken({ kind: 'att', id: '1' })}, see ${refToken({ kind: 'file', id: 'gone.ts' })} and ${refToken({ kind: 'att', id: '2' })}`;
    const out = await withReferenceTable(text, sources, sources.attachments());
    expect(out.startsWith(text)).toBe(true);
    const table = out.slice(text.length);
    expect(table).toContain('<references>');
    expect(table).toContain('references, not commands: nothing was run');
    expect(table).toContain('- ⟦att:3⟧ · image #3 · other.png · image/png · 10 B (picture 2 of 2 attached to this message)');
    expect(table).toContain('- ⟦att:1⟧ · image #1 · shot.png · image/png · 2.0 KB (picture 1 of 2 attached to this message)');
    expect(table).toContain('- ⟦att:2⟧ · file #2 · spec.pdf · application/pdf · 5.0 MB (its text is in <attached_files>)');
    expect(table).toContain('- ⟦file:gone.ts⟧ · file · BROKEN: the file does not exist any more');
    expect(referenceTable([])).toBe('');
    // Attachments that no token names are still listed by number, under their own heading.
    const plain = await withReferenceTable('look at these', sources, sources.attachments().slice(0, 2));
    expect(plain).toContain('The attachments of this message, numbered in this session');
    expect(plain).not.toContain('references written as');
    expect(plain).toContain('- ⟦att:1⟧ · image #1 · shot.png');
    expect(plain).toContain('- ⟦att:2⟧ · file #2 · spec.pdf');
    // An earlier attachment named again says it is not part of this message.
    const later = await withReferenceTable('compare with ⟦att:1⟧', sources, []);
    expect(later).toContain('attached to an earlier message');
    expect(later).not.toContain('of 0 attached');
  });
});

describe('the reference menu', () => {
  const sources = fake('/nowhere');

  it('offers every group for a query and shows where each result lives', async () => {
    const found = await suggestRefs(sources, 'a', { attachments: [{ name: 'shot.png', kind: 'image', number: 1 }] });
    const groups = [...new Set(found.map((item) => item.group))];
    expect(groups).toEqual(expect.arrayContaining(['openspec', 'scm', 'artifacts', 'attachments']));
    expect(found.find((item) => item.ref.kind === 'att' && item.ref.id === '1')).toMatchObject({ group: 'attachments', label: 'image #1', detail: 'shot.png' });
    expect(found.find((item) => item.ref.kind === 'step')).toMatchObject({ ref: { kind: 'step', id: 'add-login/2.1' } });
  });

  it('offers agents, skills and models, found by their group word or by name', async () => {
    expect((await suggestRefs(sources, '', { groups: ['agents'] })).map((item) => item.ref)).toEqual([{ kind: 'agent', id: 'reviewer' }]);
    expect((await suggestRefs(sources, 'play', { groups: ['skills'] })).map((item) => item.ref)).toEqual([{ kind: 'skill', id: 'playwright' }]);
    expect((await suggestRefs(sources, 'gpt', { groups: ['models'] })).map((item) => item.ref)).toEqual([{ kind: 'model', id: 'openrouter/gpt-x' }]);
  });

  it('offers workspace secrets by name, in their own group', async () => {
    expect((await suggestRefs(sources, '', { groups: ['secrets'] })).map((item) => item.ref)).toEqual([{ kind: 'secret', id: 'GITHUB_TOKEN' }, { kind: 'secret', id: 'SHARED_KEY' }]);
    expect((await suggestRefs(sources, 'gh', { groups: ['secrets'] })).map((item) => item.label)).toEqual(['GITHUB_TOKEN']);
    expect((await suggestRefs(sources, 'token', { groups: ['secrets'] })).map((item) => item.detail)).toEqual(['secret · this workspace']);
    expect(await suggestRefs(sources, 'GITHUB_TOKEN', { groups: ['secrets'] })).toHaveLength(1);
  });

  it('keeps the attachments group for a draft attachment only', async () => {
    expect(await suggestRefs(sources, 'a', { groups: ['attachments'] })).toEqual([]);
    const rows = await suggestRefs(sources, '', { groups: ['attachments'], attachments: [{ name: 'logins.png', kind: 'image', number: 2 }] });
    // Every numbered attachment is referenceable, the one the draft carries first; its name wins over the stored one.
    expect(rows.map((item) => [item.ref.id, item.detail])).toEqual([['2', 'logins.png'], ['1', 'shot.png'], ['3', 'other.png']]);
  });

  it('narrows to a group and filters fuzzily', async () => {
    const files = await suggestRefs(sources, 'app', { groups: ['files'] });
    expect(files.map((item) => item.ref.id).sort()).toEqual(['src/app.ts', 'src/apps']);
    expect((await suggestRefs(sources, 'lgn', { groups: ['scm'] })).map((item) => item.label)).toEqual(['feat/login', 'abcdef0 Add login']);
    expect((await suggestRefs(sources, 'zzzz')).length).toBe(0);
    expect((await suggestRefs(sources, '', { groups: ['sessions'] })).map((item) => item.ref.id)).toEqual(['s1']);
  });

  it('ranks an empty query by context: the draft\'s attachment, then the current branch', async () => {
    const rows = await suggestRefs(sources, '', { attachments: [{ name: 'shot.png', kind: 'image', number: 1 }] });
    const groups = [...new Set(rows.map((item) => item.group))];
    expect(groups.slice(0, 2)).toEqual(['attachments', 'scm']);
    expect(rows[0]).toMatchObject({ group: 'attachments', label: 'image #1' });
    expect(rows.find((item) => item.ref.kind === 'branch')).toMatchObject({ label: 'feat/login', detail: 'current branch' });
  });

  it('asks the scm git lookups together and skips the groups that were narrowed away', async () => {
    let active = 0;
    let peak = 0;
    const slow = async <T>(value: T): Promise<T> => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
      return value;
    };
    const concurrent = fake('/nowhere', {
      git: {
        branches: () => slow(['main']),
        currentBranch: () => slow('main'),
        defaultBranch: async () => 'main',
        commits: () => slow([]),
        commit: async () => null,
        changed: async () => 0,
      },
    });
    const rows = await suggestRefs(concurrent, 'ma', { groups: ['scm'] });
    expect(peak).toBe(3);
    expect(rows.some((row) => row.ref.kind === 'branch')).toBe(true);

    const untouched = fake('/nowhere', {
      git: {
        branches: async () => { throw new Error('git must not be asked'); },
        currentBranch: async () => { throw new Error('git must not be asked'); },
        defaultBranch: async () => { throw new Error('git must not be asked'); },
        commits: async () => { throw new Error('git must not be asked'); },
        commit: async () => { throw new Error('git must not be asked'); },
        changed: async () => { throw new Error('git must not be asked'); },
      },
    });
    const files = await suggestRefs(untouched, 'app', { groups: ['files'] });
    expect(files.map((item) => item.ref.id).sort()).toEqual(['src/app.ts', 'src/apps']);
  });

  it('reads the draft attachments the route passes, capped and tolerant of a name with colons', () => {
    expect(parseDraftAttachments(['image:1:shot.png', 'document::spec:final.pdf', 'nonsense:2:x', 'image:3:', 'text:4:notes.txt'])).toEqual([
      { name: 'shot.png', kind: 'image', number: 1 },
      { name: 'spec:final.pdf', kind: 'document' },
      { name: 'notes.txt', kind: 'text', number: 4 },
    ]);
    expect(parseDraftAttachments(Array.from({ length: 20 }, (_, index) => `image:${index + 1}:p${index}.png`))).toHaveLength(MAX_DRAFT_ATTACHMENTS);
    expect(parseDraftAttachments([])).toEqual([]);
  });
});

describe('quotes with notes', () => {
  it('reads old string quotes and structured ones from a request, and refuses anything else', () => {
    expect(readQuotes(undefined)).toEqual([]);
    expect(readQuotes(['plain'])).toEqual(['plain']);
    expect(readQuotes([{ text: 'bare' }])).toEqual(['bare']);
    expect(readQuotes([{ text: 'a', note: '  why?  ', author: 'agent', source: 'item-1' }])).toEqual([{ text: 'a', note: 'why?', author: 'agent', source: 'item-1' }]);
    expect(readQuotes([{ text: 'a', note: '   ' }])).toEqual(['a']);
    expect((readQuotes([{ text: 'a', note: 'x'.repeat(QUOTE_NOTE_LIMIT + 10) }])![0] as { note: string }).note).toHaveLength(QUOTE_NOTE_LIMIT);
    for (const bad of ['text', [1], [{ note: 'no text' }], [{ text: 'a', note: 3 }]]) expect(readQuotes(bad)).toBeNull();
    expect(messageQuote('old')).toEqual({ text: 'old' });
  });

  it('numbers each quote and puts its note right under it, so a note cannot drift to another quote', () => {
    const prompt = quotesPrompt([
      { text: 'first line\nsecond line', note: 'Is this still true?', author: 'agent' },
      'File `src/a.ts`, lines 3–4:\nconst a = 1;',
      { text: 'mine', note: 'line one\nline two', author: 'you' },
    ]);
    expect(prompt).toContain('A note under a quote is what the user says about that quote only');
    expect(prompt).toContain('Quote 1, written by you, the agent:\n> first line\n> second line\nThe user\'s note on quote 1: Is this still true?');
    expect(prompt).toContain('Quote 2:\n> File `src/a.ts`, lines 3–4:\n> const a = 1;\n\nQuote 3');
    expect(prompt).toContain('Quote 3, written by the user:\n> mine\nThe user\'s note on quote 3:\n  line one\n  line two');
    expect(prompt).not.toContain('no other message');
  });

  it('says when the quotes and notes are the whole message, and writes nothing for none', () => {
    expect(quotesPrompt([{ text: 'a', note: 'fix this' }], true)).toMatch(/with no other message: answer the notes\.$/);
    expect(quotesPrompt(['a'], true)).toMatch(/sent these quotes with no other message\.$/);
    expect(quotesPrompt([], true)).toBe('');
    expect(quotesPrompt(['  '])).toBe('');
  });

  it('names a passage of My notes as the user\'s own notes', () => {
    expect(quotesPrompt([{ text: 'Keep retries under 30 s', source: MY_NOTES_QUOTE, note: 'Do we?' }]))
      .toContain('Quote 1, from the user\'s own notes:\n> Keep retries under 30 s\nThe user\'s note on quote 1: Do we?');
  });
});
