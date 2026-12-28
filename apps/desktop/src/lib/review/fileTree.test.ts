import { describe, expect, it } from 'vitest';
import type { DiffFile, FileOrder } from '@howlness/protocol';
import { earliestLayer, fileTree, nameParts, orderTip, treeOrder, visibleRows, type TreeNode } from './fileTree';

const file = (path: string, rank?: number, layer: number | null = null): DiffFile => ({
  path, added: 1, removed: 0, patch: '',
  ...(rank === undefined ? {} : { order: { rank, layer, why: 'Because.', uses: [], usedBy: [] } satisfies FileOrder }),
});
const labels = (nodes: TreeNode[]): string[] => visibleRows(nodes, () => false).map(({ node, depth }) => `${'  '.repeat(depth)}${node.kind === 'folder' ? `${node.label}/` : node.key}`);

describe('fileTree', () => {
  it('merges folders that hold one folder, and lists folders then files by path without a reading order', () => {
    expect(labels(fileTree([file('apps/web/src/b.ts'), file('README.md'), file('apps/web/src/a.ts'), file('apps/web/test/a.test.ts')]))).toEqual([
      'apps/web/',
      '  src/',
      '    apps/web/src/a.ts',
      '    apps/web/src/b.ts',
      '  test/',
      '    apps/web/test/a.test.ts',
      'README.md',
    ]);
  });

  it('keeps the files of a folder together when a subfolder ranks between them in the same layer', () => {
    const files = [file('docs/a.md', 0, 0), file('docs/specs/b.md', 1, 0), file('docs/c.md', 2, 0)];
    expect(treeOrder(files).map((item) => item.path)).toEqual(['docs/specs/b.md', 'docs/a.md', 'docs/c.md']);
  });

  it('puts each folder and file at its earliest rank, and the diff follows the tree', () => {
    const files = [file('docs/plan.md', 0, 0), file('src/store.ts', 3, 2), file('src/ui/View.svelte', 1, 1), file('src/ui/View.css', 2, 1), file('package.json', 4)];
    expect(labels(fileTree(files))).toEqual([
      'docs/',
      '  docs/plan.md',
      'src/',
      '  ui/',
      '    src/ui/View.svelte',
      '    src/ui/View.css',
      '  src/store.ts',
      'package.json',
    ]);
    expect(treeOrder(files).map((item) => item.path)).toEqual(['docs/plan.md', 'src/ui/View.svelte', 'src/ui/View.css', 'src/store.ts', 'package.json']);
    expect(earliestLayer(files.slice(1))).toBe(1);
    expect(earliestLayer([file('package.json', 4)])).toBeNull();
  });

  it('leaves out what is inside a folded folder', () => {
    const tree = fileTree([file('src/a.ts'), file('src/b.ts'), file('z.ts')]);
    expect(visibleRows(tree, (folder) => folder.key === 'src').map(({ node }) => node.key)).toEqual(['src', 'z.ts']);
  });

  it('says why a file sits where it does', () => {
    const tip = orderTip({ ...file('src/a.ts'), order: { rank: 0, layer: 1, why: 'Start here.', uses: ['src/b.ts'], usedBy: [] } });
    expect(tip).toBe('src/a.ts\nLayer 1: Start here.\nUses b.ts');
  });

  it('splits a name so the end that tells files apart is never cut', () => {
    expect(nameParts('src/grid.component.html')).toEqual({ stem: 'grid.component', tail: '.html' });
    expect(nameParts('src/grid.component.spec.ts')).toEqual({ stem: 'grid.component', tail: '.spec.ts' });
    expect(nameParts('Makefile')).toEqual({ stem: 'Makefile', tail: '' });
    expect(nameParts('.gitignore')).toEqual({ stem: '.gitignore', tail: '' });
  });
});
