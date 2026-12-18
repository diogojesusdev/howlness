import { describe, expect, it } from 'vitest';
import { parseFileRange, parseRich, parseTabs, parseTasks, sliceLines } from './rich';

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

  it('still draws the old mai- prefix from sessions saved before the rename', () => {
    const [segment] = parseRich('```mai-details\ntitle: T\n---\nbody\n```');
    expect(segment!.type).toBe('block');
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
