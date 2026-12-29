import { describe, expect, it } from 'vitest';
import { inlineSegments, parseFileRange, parseRich, parseTabs, parseTasks, sliceLines } from './rich';

describe('parseRich with XML-style tags', () => {
  it('reads a tabs tag with a table body like the fenced form', () => {
    const tagged = parseRich('<howl-tabs>\n=== Index\n| Group | Ideas |\n|---|---|\n| a | b |\n=== Notes\nplain\n</howl-tabs>');
    const fenced = parseRich('```howl-tabs\n=== Index\n| Group | Ideas |\n|---|---|\n| a | b |\n=== Notes\nplain\n```');
    expect(tagged).toEqual(fenced);
    expect(tagged).toHaveLength(1);
    expect(parseTabs((tagged[0] as { block: { body: string } }).block.body).map((tab) => tab.title)).toEqual(['Index', 'Notes']);
  });

  it('takes a tag glued to the paragraph before it, and text after the closing tag', () => {
    const segments = parseRich('Here is the map: <howl-tabs>=== One\nfirst\n=== Two\nsecond</howl-tabs> Done.');
    expect(segments.map((segment) => segment.type)).toEqual(['text', 'block', 'text']);
    expect((segments[0] as { text: string }).text).toBe('Here is the map: ');
    expect((segments[2] as { text: string }).text).toBe(' Done.');
    expect(segments[1]).toMatchObject({ block: { kind: 'tabs', body: '=== One\nfirst\n=== Two\nsecond' } });
  });

  it('turns attributes into meta and handles a one-line tag', () => {
    const [segment] = parseRich('<howl-code title="Handler" lang=ts>const a = 1;</howl-code>');
    expect(segment).toMatchObject({ type: 'block', block: { kind: 'code', meta: { title: 'Handler', lang: 'ts' }, body: 'const a = 1;' } });
  });

  it('leaves an unclosed tag as text while streaming', () => {
    const segments = parseRich('Intro\n<howl-tabs>\n=== One\nfirst');
    expect(segments).toHaveLength(1);
    expect(segments[0]!.type).toBe('text');
  });
});

describe('parseRich with an HTML details element', () => {
  const detailsOf = (input: string) => parseRich(input).flatMap((segment) => (segment.type === 'block' && segment.block.kind === 'details' ? [segment.block] : []));
  const kinds = (input: string) => parseRich(input).map((segment) => (segment.type === 'text' ? 'text' : segment.block.kind));

  it('draws the reported shape as a details block and keeps the prose around it in order', () => {
    const input = [
      'Landed on main.',
      '',
      '<details> <summary>Technical details</summary>',
      '',
      'Confirmed on local `main`; nothing was pushed.',
      '',
      '- Checks: unit and integration passed.',
      '',
      '</details>',
      '',
      'Anything else?',
    ].join('\n');
    expect(kinds(input)).toEqual(['text', 'details', 'text']);
    const [block] = detailsOf(input);
    expect(block).toMatchObject({ meta: { title: 'Technical details' }, body: 'Confirmed on local `main`; nothing was pushed.\n\n- Checks: unit and integration passed.' });
    expect(block!.meta.open).toBeUndefined();
    const segments = parseRich(input);
    expect(segments[0]).toMatchObject({ type: 'text', text: 'Landed on main.\n' });
    expect(segments[2]).toMatchObject({ type: 'text', text: '\nAnything else?' });
  });

  it('reads the usual layout variations the same way', () => {
    const expected = { meta: { title: 'Technical details' }, body: 'The body.' };
    for (const input of [
      '<details>\n<summary>Technical details</summary>\n\nThe body.\n\n</details>',
      '<details><summary>Technical details</summary>\nThe body.\n</details>',
      '<details><summary>Technical details</summary>The body.</details>',
      '<DETAILS>\r\n<SUMMARY>Technical details</SUMMARY>\r\nThe body.\r\n</DETAILS>',
      '<details>\n  <summary>\n    Technical details\n  </summary>\n\nThe body.\n</details>',
      '<details>\n<summary><b>Technical details</b></summary>\nThe body.\n</details>',
      '<details>\n<summary>**Technical details**</summary>\nThe body.\n</details>',
    ]) {
      expect(detailsOf(input), input).toHaveLength(1);
      expect(detailsOf(input)[0], input).toMatchObject(expected);
    }
  });

  it('keeps an open attribute, a missing summary and the text after the closing tag', () => {
    expect(detailsOf('<details open><summary>Why</summary>Body</details>')[0]!.meta).toEqual({ title: 'Why', open: 'true' });
    expect(detailsOf('<details>\nJust a body\n</details>')[0]).toMatchObject({ meta: { title: 'Details' }, body: 'Just a body' });
    expect(parseRich('<details><summary>A</summary>B</details> and then more')).toEqual([
      { type: 'block', block: { kind: 'details', meta: { title: 'A' }, body: 'B' } },
      { type: 'text', text: ' and then more' },
    ]);
  });

  it('keeps the body markdown, including a fenced block that shows a details tag', () => {
    const input = ['<details>', '<summary>Technical details</summary>', '', '~~~md', '<details>', '</details>', '~~~', '', 'After `</details>` inline.', '</details>'].join('\n');
    expect(kinds(input)).toEqual(['details']);
    expect(detailsOf(input)[0]!.body).toBe('~~~md\n<details>\n</details>\n~~~\n\nAfter `</details>` inline.');
  });

  it('matches nested elements by depth and leaves the inner one in the body', () => {
    const input = '<details><summary>Outer</summary>\n<details><summary>Inner</summary>x</details>\ntail\n</details>\nafter';
    expect(kinds(input)).toEqual(['details', 'text']);
    expect(detailsOf(input)[0]).toMatchObject({ meta: { title: 'Outer' }, body: '<details><summary>Inner</summary>x</details>\ntail' });
  });

  it('does not reinterpret an example in a code fence, an indented block, a quote or inline code', () => {
    for (const input of [
      '```html\n<details>\n<summary>Technical details</summary>\nx\n</details>\n```',
      '~~~\n<details><summary>T</summary>x</details>\n~~~',
      '```md\n<details>\n<summary>Open and never closed</summary>\nstreaming',
      '    <details><summary>T</summary>x</details>',
      '> <details><summary>T</summary>x</details>',
      'Write `<details><summary>T</summary>x</details>` to fold it.',
      'Use <details><summary>T</summary>x</details> to fold it.',
    ]) {
      expect(kinds(input), input).toEqual(['text']);
    }
  });

  it('leaves unclosed, malformed and unrelated markup as text', () => {
    for (const input of [
      '<details>\n<summary>Technical details</summary>\nstill streaming',
      '<details>\n<summary>Technical details\nno closing summary\n</details>',
      '<details class="x"><summary>T</summary>x</details>',
      '<div><script>alert(1)</script></div>',
      '</details>\nstray closing tag',
    ]) {
      expect(kinds(input), input).toEqual(['text']);
    }
  });

  it('draws a details element after an earlier code fence has closed', () => {
    expect(kinds('```ts\nconst a = 1;\n```\n\n<details><summary>T</summary>x</details>')).toEqual(['text', 'details']);
  });

  it('keeps title markup as plain text', () => {
    expect(detailsOf('<details><summary><script>alert(1)</script>A &amp; B</summary>x</details>')[0]!.meta.title).toBe('alert(1)A & B');
  });
});

describe('parseRich', () => {
  it('keeps plain markdown as text', () => {
    const segments = parseRich('# Title\n\nSome **bold** text.');
    expect(segments).toHaveLength(1);
    expect(segments[0]!.type).toBe('text');
  });

  it('parses every widget kind with meta and body', () => {
    const markdown = [
      'Before',
      '```howl-code',
      'title: Handler',
      'lang: ts',
      'why: keeps it flat',
      '---',
      'const a = 1;',
      '```',
      '```howl-tasks',
      'title: Checklist',
      '---',
      '- [x] 1 Done',
      '- [ ] 2 Todo',
      '```',
      '```howl-diff',
      'file: src/a.ts',
      '---',
      '@@ -1 +1 @@',
      '-old',
      '+new',
      '```',
      '```howl-details',
      'title: Notes',
      '---',
      'hidden text',
      '```',
      '```howl-tabs',
      '=== Before',
      'old',
      '=== After',
      'new',
      '```',
      'After',
    ].join('\n');

    const segments = parseRich(markdown);
    const blocks = segments.filter((segment) => segment.type === 'block');
    expect(blocks).toHaveLength(5);
    const kinds = blocks.map((segment) => (segment.type === 'block' ? segment.block.kind : ''));
    expect(kinds).toEqual(['code', 'tasks', 'diff', 'details', 'tabs']);

    const code = blocks[0]!;
    if (code.type === 'block') {
      expect(code.block.meta.title).toBe('Handler');
      expect(code.block.meta.lang).toBe('ts');
      expect(code.block.body).toBe('const a = 1;');
    }
    expect(segments[0]!.type).toBe('text');
    expect(segments[segments.length - 1]!.type).toBe('text');
  });

  it('leaves another fence prefix as text', () => {
    const segments = parseRich('```other​-details\ntitle: T\n---\nbody\n```');
    expect(segments).toHaveLength(1);
    expect(segments[0]!.type).toBe('text');
  });

  it('leaves an unclosed fence as text (streaming)', () => {
    const segments = parseRich('```howl-tasks\n- [ ] still streaming');
    expect(segments).toHaveLength(1);
    expect(segments[0]!.type).toBe('text');
  });

  it('supports tilde fences and longer backtick fences', () => {
    const segments = parseRich('~~~howl-details\ntitle: T\n---\nbody\n~~~');
    expect(segments).toHaveLength(1);
    expect(segments[0]!.type).toBe('block');
  });

  it('reads the keys of a status block without a --- line', () => {
    const [segment] = parseRich('```howl-status\nchange: demo-change\n```');
    expect(segment).toMatchObject({ type: 'block', block: { kind: 'status', meta: { change: 'demo-change' }, body: '' } });
  });

  it('reads a refs block title from its meta, and leaves the cards as body lines without one', () => {
    const plain = parseRich('```howl-refs\nfile: src/a.ts:10-20 | Handler\n```');
    expect(plain[0]).toMatchObject({ type: 'block', block: { kind: 'refs', meta: {}, body: 'file: src/a.ts:10-20 | Handler' } });
    const titled = parseRich('```howl-refs\ntitle: Files touched\n---\nfile: src/a.ts:10-20 | Handler\n```');
    expect(titled[0]).toMatchObject({ type: 'block', block: { kind: 'refs', meta: { title: 'Files touched' }, body: 'file: src/a.ts:10-20 | Handler' } });
  });

  it('reads a refs title line without a --- separator and keeps the reference lines in the body', () => {
    const [segment] = parseRich('```howl-refs\ntitle: Files behind this comparison\nfile: src/a.ts:10-20 | Handler\nfile: src/b.ts | Other\n```');
    expect(segment).toMatchObject({
      type: 'block',
      block: { kind: 'refs', meta: { title: 'Files behind this comparison' }, body: 'file: src/a.ts:10-20 | Handler\nfile: src/b.ts | Other' },
    });
    const [bare] = parseRich('```howl-refs\nfile: src/a.ts\ntitle: not a meta line after a reference\n```');
    expect(bare).toMatchObject({ type: 'block', block: { kind: 'refs', meta: {}, body: 'file: src/a.ts\ntitle: not a meta line after a reference' } });
  });

  it('drops refs blocks from the segments a message draws inline, keeping its text and other blocks', () => {
    const text = [
      'Before the references',
      '```howl-refs',
      'title: Files behind this comparison',
      'file: src/a.ts | Handler',
      '```',
      '**After** the references.',
      '```howl-details',
      'title: Notes',
      '---',
      'kept',
      '```',
    ].join('\n');
    const inline = inlineSegments(text);
    expect(inline.map((segment) => (segment.type === 'text' ? 'text' : segment.block.kind))).toEqual(['text', 'text', 'details']);
    expect(inline.some((segment) => segment.type === 'block' && segment.block.kind === 'refs')).toBe(false);
    expect(inline[0]).toMatchObject({ type: 'text', text: 'Before the references' });
    expect(inline[1]).toMatchObject({ type: 'text', text: '**After** the references.' });
  });
});

describe('howl-approach blocks', () => {
  it('reads a fenced approach block with its pattern, one-line why and optional plan body', () => {
    const [segment] = parseRich([
      '```howl-approach',
      'pattern: best-of-n',
      'why: Three cheap attempts and the tests pick the winner.',
      '---',
      'Run three task sub-agents and score them with the test suite.',
      '```',
    ].join('\n'));
    expect(segment).toMatchObject({
      type: 'block',
      block: {
        kind: 'approach',
        meta: { pattern: 'best-of-n', why: 'Three cheap attempts and the tests pick the winner.' },
        body: 'Run three task sub-agents and score them with the test suite.',
      },
    });
  });

  it('reads the tag form and a bare why in the body', () => {
    const [tagged] = parseRich('<howl-approach pattern="council-of-models" why="Different model families help here.">Two proposals and a vote.</howl-approach>');
    expect(tagged).toMatchObject({
      type: 'block',
      block: { kind: 'approach', meta: { pattern: 'council-of-models', why: 'Different model families help here.' }, body: 'Two proposals and a vote.' },
    });
    const [bare] = parseRich('```howl-approach\npattern: parallel-lanes\n---\nThree independent lanes.\n```');
    expect(bare).toMatchObject({ type: 'block', block: { kind: 'approach', meta: { pattern: 'parallel-lanes' }, body: 'Three independent lanes.' } });
  });

  it('leaves an unknown or missing pattern id as plain text/code, with nothing lost and no card', () => {
    const unknown = parseRich('Before\n```howl-approach\npattern: made-up\nwhy: nope\n---\nbody text\n```\nAfter');
    expect(unknown.every((segment) => segment.type === 'text')).toBe(true);
    expect(unknown.map((segment) => (segment.type === 'text' ? segment.text : '')).join('\n')).toContain('pattern: made-up');
    expect(unknown.map((segment) => (segment.type === 'text' ? segment.text : '')).join('\n')).toContain('body text');
    const metaOnly = parseRich('```howl-approach\npattern: council-of-models\nwhy: Two model families help.\n```');
    expect(metaOnly).toHaveLength(1);
    expect(metaOnly[0]).toMatchObject({ type: 'block', block: { kind: 'approach', meta: { pattern: 'council-of-models', why: 'Two model families help.' }, body: '' } });
    const inlineBody = parseRich('```howl-approach\npattern: parallel-lanes\nwhy: Three lanes.\nLane A owns docs, lane B the API.\n```');
    expect(inlineBody[0]).toMatchObject({ type: 'block', block: { kind: 'approach', meta: { pattern: 'parallel-lanes', why: 'Three lanes.' }, body: 'Lane A owns docs, lane B the API.' } });
    const missing = parseRich('```howl-approach\nwhy: no pattern given\n```');
    expect(missing.every((segment) => segment.type === 'text')).toBe(true);
    const unknownTag = parseRich('Intro <howl-approach pattern="not-real">keep me</howl-approach> done');
    expect(unknownTag.every((segment) => segment.type === 'text')).toBe(true);
    expect(unknownTag.map((segment) => (segment.type === 'text' ? segment.text : '')).join('')).toContain('not-real');
  });
});

describe('parseTasks', () => {
  it('parses groups, states, ids and details', () => {
    const groups = parseTasks([
      '## Release',
      '- [x] 1.1 Done',
      '- [~] 1.2 Doing',
      '  detail line',
      '- [!] 1.3 Blocked',
      '## Cleanup',
      '- [ ] 2.1 Todo',
    ].join('\n'));
    expect(groups).toHaveLength(2);
    expect(groups[0]!.name).toBe('Release');
    expect(groups[0]!.items.map((item) => item.state)).toEqual(['done', 'doing', 'blocked']);
    expect(groups[0]!.items[0]!.id).toBe('1.1');
    expect(groups[0]!.items[1]!.details).toEqual(['detail line']);
    expect(groups[1]!.items[0]!.state).toBe('open');
  });

  it('ignores lines that are not tasks', () => {
    expect(parseTasks('just text')).toEqual([]);
  });
});

describe('parseTabs', () => {
  it('splits tabs on === lines', () => {
    const tabs = parseTabs('=== Before\nold\n=== After\nnew');
    expect(tabs.map((tab) => tab.title)).toEqual(['Before', 'After']);
    expect(tabs[1]!.body).toBe('new');
  });
});

describe('file ranges', () => {
  it('parses path:from-to', () => {
    expect(parseFileRange('src/a.ts:10-20')).toEqual({ path: 'src/a.ts', from: 10, to: 20 });
    expect(parseFileRange('src/a.ts:10')).toEqual({ path: 'src/a.ts', from: 10, to: null });
    expect(parseFileRange('src/a.ts')).toEqual({ path: 'src/a.ts', from: null, to: null });
  });

  it('slices the requested lines', () => {
    const content = 'a\nb\nc\nd';
    expect(sliceLines(content, 2, 3)).toBe('b\nc');
    expect(sliceLines(content, null, null)).toBe(content);
  });
});
