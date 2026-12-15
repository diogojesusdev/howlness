import { describe, expect, it } from 'vitest';
import { bareFilePaths, fileCodeHref, fileOfBlobUrl, fileOfCode, fileOfHref, parseInternalHref, parseRefLine, parseRefs, uniqueBarePath, type BareFileResolver } from './internalLinks';
import { parseRich } from './rich';

describe('parseInternalHref', () => {
  it('reads file links with a line range', () => {
    expect(parseInternalHref('howlness:file/src/a.ts#L10-20')).toEqual({ kind: 'file', path: 'src/a.ts', from: 10, to: 20 });
    expect(parseInternalHref('howlness:file/src/a.ts')).toEqual({ kind: 'file', path: 'src/a.ts', from: null, to: null });
  });

  it('reads session and change links', () => {
    expect(parseInternalHref('howlness:session/abc')).toEqual({ kind: 'session', id: 'abc' });
    expect(parseInternalHref('howlness:change/add-thing')).toEqual({ kind: 'change', id: 'add-thing' });
  });

  it('refuses other schemes but preserves explicit paths in other folders', () => {
    expect(parseInternalHref('https://example.com')).toBeNull();
    expect(parseInternalHref('howlness:file/../shared/action.yml#L9')).toMatchObject({ path: '../shared/action.yml', from: 9 });
    expect(parseInternalHref('howlness:file//home/me/action.yml')).toMatchObject({ path: '/home/me/action.yml' });
    expect(parseInternalHref('howlness:session/')).toBeNull();
  });
});

describe('parseRefLine', () => {
  it('reads settings links, which the engine builds with settingsHref', () => {
    expect(parseInternalHref('howlness:settings/workspace/mcp/kubernetes')).toEqual({ kind: 'settings', level: 'workspace', section: 'mcp', name: 'kubernetes' });
    expect(parseInternalHref('howlness:settings/app/cli')).toEqual({ kind: 'settings', level: 'app', section: 'cli', name: null });
    expect(parseInternalHref('howlness:settings/app/skills/my%20skill')).toMatchObject({ name: 'my skill' });
    expect(parseInternalHref('howlness:settings/team/mcp')).toBeNull();
    expect(parseInternalHref('howlness:settings/app/themes')).toBeNull();
    expect(parseRefLine('settings: app/mcp/docs | Docs MCP')?.target).toEqual({ kind: 'settings', level: 'app', section: 'mcp', name: 'docs' });
  });

  it('parses kind, target and label', () => {
    expect(parseRefLine('file: src/a.ts:10-40 | The handler')).toEqual({
      target: { kind: 'file', path: 'src/a.ts', from: 10, to: 40 },
      label: 'The handler',
    });
    expect(parseRefLine('- session: s1')).toEqual({ target: { kind: 'session', id: 's1' }, label: 's1' });
  });

  it('skips lines that are not references', () => {
    expect(parseRefs('hello\nchange: c1 | Plan\nfile: ../x')).toHaveLength(2);
  });

  it('is a block the rich parser recognises', () => {
    const [segment] = parseRich('```howl-refs\nfile: a.ts\n```');
    expect(segment).toMatchObject({ type: 'block', block: { kind: 'refs', body: 'file: a.ts' } });
  });
});

describe('reference chips', () => {
  it('reads pr, jira and task links', () => {
    expect(parseInternalHref('howlness:pr/acme/api/21')).toEqual({ kind: 'pr', host: null, repo: 'acme/api', number: 21 });
    expect(parseInternalHref('howlness:pr/ghe.corp.com/acme/api/21')).toEqual({ kind: 'pr', host: 'ghe.corp.com', repo: 'acme/api', number: 21 });
    expect(parseInternalHref('howlness:jira/sprint-123')).toEqual({ kind: 'jira', key: 'SPRINT-123' });
    expect(parseInternalHref('howlness:task/10.3')).toEqual({ kind: 'task', change: null, id: '10.3' });
    expect(parseInternalHref('howlness:task/SPRINT-1-add-thing/10.3')).toEqual({ kind: 'task', change: 'SPRINT-1-add-thing', id: '10.3' });
    expect(parseInternalHref('howlness:jira/not-a-key')).toBeNull();
    expect(parseInternalHref('howlness:pr/acme/api/x')).toBeNull();
  });

  it('parses pr, jira and task lines of a refs block', () => {
    expect(parseRefLine('pr: acme/api#21 | The fix')).toEqual({ target: { kind: 'pr', host: null, repo: 'acme/api', number: 21 }, label: 'The fix' });
    expect(parseRefLine('pr: https://ghe.corp.com/acme/api/pull/9')?.target).toEqual({ kind: 'pr', host: 'ghe.corp.com', repo: 'acme/api', number: 9 });
    expect(parseRefLine('jira: SPRINT-5')).toEqual({ target: { kind: 'jira', key: 'SPRINT-5' }, label: 'SPRINT-5' });
    expect(parseRefLine('task: 4.2 | Wire it')?.target).toEqual({ kind: 'task', change: null, id: '4.2' });
    expect(parseRefLine('jira: nope')).toBeNull();
  });
});

describe('artifact links', () => {
  it('parses an artifact href and a refs line', () => {
    expect(parseInternalHref('howlness:artifact/a1b2')).toEqual({ kind: 'artifact', id: 'a1b2' });
    expect(parseRefLine('artifact: a1b2 | Icon concepts')).toEqual({ target: { kind: 'artifact', id: 'a1b2' }, label: 'Icon concepts' });
  });
});

describe('files written as inline code', () => {
  it('turns a path with a folder or a line into a file target', () => {
    expect(fileOfCode('apps/engine/src/plan.ts:139-169')).toEqual({ kind: 'file', path: 'apps/engine/src/plan.ts', from: 139, to: 169 });
    expect(fileOfCode('apps/engine/src/sessions.ts')).toEqual({ kind: 'file', path: 'apps/engine/src/sessions.ts', from: null, to: null });
    expect(fileOfCode('src/a.ts#L10-20')).toEqual({ kind: 'file', path: 'src/a.ts', from: 10, to: 20 });
    expect(fileOfCode('./src/a.ts:7')).toEqual({ kind: 'file', path: 'src/a.ts', from: 7, to: null });
    expect(fileOfCode('index.ts:12')).toEqual({ kind: 'file', path: 'index.ts', from: 12, to: null });
    expect(fileOfCode('src/a.ts:12:5')?.from).toBe(12);
    expect(fileOfCode('.github/workflows/release.yml')?.path).toBe('.github/workflows/release.yml');
    expect(fileOfCode('C:\\repos\\shared\\action.yml:320-323')).toMatchObject({ path: 'C:/repos/shared/action.yml', from: 320, to: 323 });
    expect(fileOfCode('/etc/hosts.conf')?.path).toBe('/etc/hosts.conf');
    expect(fileOfCode('../shared/action.yml')?.path).toBe('../shared/action.yml');
  });

  it('leaves everything else as code', () => {
    for (const text of ['index.ts', 'package.json', 'v1.2.3', 'a/b', 'PlanWatch', '#nudgeStalePlan', 'set_goal', 'github.com/a/b.go', 'https://x.com/a.ts', 'src/a.ts foo', 'npm run build.sh now', 'x = a.b']) {
      expect(fileOfCode(text), text).toBeNull();
    }
  });

  describe('explicit local markdown destinations', () => {
    it('keeps absolute paths, spaces and line ranges', () => {
      expect(fileOfHref('file:///C:/other%20repo/action.yml#L320-L323')).toEqual({ kind: 'file', path: 'C:/other repo/action.yml', from: 320, to: 323 });
      expect(fileOfHref('C:\\other%20repo\\action.yml#L7')).toMatchObject({ path: 'C:\\other repo\\action.yml', from: 7 });
      expect(fileOfHref('action.yml')).toMatchObject({ path: 'action.yml' });
      expect(fileOfHref('../shared/action.yml')).toMatchObject({ path: '../shared/action.yml' });
    });
    it('does not reinterpret remote URLs or unsafe schemes as local files', () => {
      for (const href of ['https://github.com/o/r/blob/main/action.yml#L320', 'https://example.com/src/a.ts', 'javascript:alert(1)', 'file://remote/share/a.ts', 'mailto:a@example.com']) {
        expect(fileOfHref(href)).toBeNull();
      }
    });
  });

  describe('a name written without its folder', () => {
    const index = bareFilePaths([
      'apps/desktop/src/lib/components/PromptEditor.svelte',
      'apps/desktop/src/lib/components/Files.svelte',
      'apps/engine/src/plan.ts',
      'apps/engine/package.json',
      'package.json',
      'src/a.ts',
    ]);
    const resolve: BareFileResolver = (name) => uniqueBarePath(index, name);

    it('resolves through the index to the one file of that name', () => {
      expect(fileOfCode('PromptEditor.svelte', resolve)).toEqual({ kind: 'file', path: 'apps/desktop/src/lib/components/PromptEditor.svelte', from: null, to: null });
      expect(fileOfCode('PromptEditor.svelte:34', resolve)).toEqual({ kind: 'file', path: 'apps/desktop/src/lib/components/PromptEditor.svelte', from: 34, to: null });
      expect(fileOfCode('PromptEditor.svelte:34-40', resolve)?.to).toBe(40);
      expect(parseInternalHref(fileCodeHref('PromptEditor.svelte', resolve)!)).toEqual({
        kind: 'file', path: 'apps/desktop/src/lib/components/PromptEditor.svelte', from: null, to: null,
      });
    });

    it('leaves an ambiguous or missing name as code, even with a line number', () => {
      expect(bareFilePaths(['a/index.ts', 'b/index.ts']).get('index.ts')).toHaveLength(2);
      for (const text of ['index.ts', 'index.ts:12', 'package.json', 'missing.svelte', 'missing.svelte:3']) {
        expect(fileOfCode(text, resolve), text).toBeNull();
      }
      expect(fileCodeHref('index.ts', resolve)).toBeNull();
    });

    it('keeps the other inline-code cases out of it', () => {
      for (const text of ['v1.2.3', 'a/b', 'PlanWatch', 'set_goal', 'github.com/a/b.go', 'https://x.com/a.ts', 'src/a.ts foo', 'npm run build.sh now', 'x = a.b']) {
        expect(fileOfCode(text, resolve), text).toBeNull();
      }
    });

    it('takes a path that carries its folder as written, without asking the index', () => {
      const asked: string[] = [];
      const spy: BareFileResolver = (name) => {
        asked.push(name);
        return null;
      };
      expect(fileOfCode('src/a.ts:7', spy)).toEqual({ kind: 'file', path: 'src/a.ts', from: 7, to: null });
      expect(fileOfCode('PromptEditor.svelte', spy)).toBeNull();
      expect(asked).toEqual(['PromptEditor.svelte']);
    });
  });

  it('writes the link the app opens, with the lines', () => {
    expect(fileCodeHref('apps/engine/src/plan.ts:139-169')).toBe('howlness:file/apps/engine/src/plan.ts#L139-169');
    expect(fileCodeHref('src/a.ts:7')).toBe('howlness:file/src/a.ts#L7');
    expect(fileCodeHref('src/a.ts')).toBe('howlness:file/src/a.ts');
    expect(parseInternalHref(fileCodeHref('src/a.ts:7-9')!)).toEqual({ kind: 'file', path: 'src/a.ts', from: 7, to: 9 });
    expect(fileCodeHref('PlanWatch')).toBeNull();
  });
});

describe('GitHub blob links', () => {
  it('become file targets without the branch', () => {
    expect(fileOfBlobUrl('https://ghe.example.com/o/r/blob/feature/SPRINT-1-x/openspec/changes/c/proposal.md#L9-L13')).toEqual({ kind: 'file', path: 'openspec/changes/c/proposal.md', from: 9, to: 13 });
    expect(fileOfBlobUrl('https://github.com/o/r/blob/main/src/a.ts#L7')).toEqual({ kind: 'file', path: 'src/a.ts', from: 7, to: null });
    expect(fileOfBlobUrl('https://github.com/o/r/blob/main/README.md')).toEqual({ kind: 'file', path: 'README.md', from: null, to: null });
    expect(fileOfBlobUrl('https://github.com/o/r/pull/3')).toBeNull();
  });
});