import { describe, expect, it } from 'vitest';
import { ORDER_FILE_LIMIT, readingOrder, type OrderInput } from '../src/reviewOrder.js';

const ordered = (files: OrderInput[]) => [...readingOrder(files)].sort((a, b) => a[1].rank - b[1].rank).map(([file, order]) => `${order.layer ?? '?'} ${file}`);

describe('readingOrder', () => {
  it('reads docs first, then code from the files that use the others, with templates and tests next to their code', () => {
    const files: OrderInput[] = [
      { path: 'src/types.ts', status: 'M', content: 'export interface Widget { id: string }\nexport type Id = string;\n' },
      { path: 'src/repo.ts', status: 'M', content: "import type { Widget } from './types';\nexport const load = (): Widget[] => [];\n" },
      { path: 'src/service.ts', status: 'M', content: "import { load } from './repo.js';\nimport type { Id } from './types';\nexport function find(id: Id) { return load().find((w) => w.id === id); }\n" },
      { path: 'src/api.ts', status: 'A', content: "// import { nope } from './gone';\nimport { find } from './service';\nexport const get = (id: string) => find(id);\n" },
      { path: 'src/api.html', status: 'A' },
      { path: 'src/api.spec.ts', status: 'A', content: "import { get } from './api';\nit('gets', () => get('1'));\n" },
      { path: 'test/other.test.ts', status: 'M', content: "import { x } from 'vitest';\n" },
      { path: 'docs/widgets.md', status: 'A' },
      { path: 'package.json', status: 'M' },
      { path: 'src/old.ts', status: 'D' },
    ];
    expect(ordered(files)).toEqual([
      '0 docs/widgets.md',
      '1 src/api.ts', '1 src/api.html', '1 src/api.spec.ts',
      '2 src/service.ts',
      '3 src/repo.ts',
      '4 src/types.ts',
      '5 test/other.test.ts',
      '? package.json',
      '? src/old.ts',
    ]);
    const order = readingOrder(files);
    expect(order.get('src/repo.ts')).toMatchObject({ uses: ['src/types.ts'], usedBy: ['src/service.ts'], why: 'Read it after the changed files that use it.' });
    expect(order.get('src/api.spec.ts')?.why).toBe('Read with api.ts.');
    expect(order.get('src/old.ts')?.why).toMatch(/^Removed/);
  });

  it('puts files that use each other in one layer', () => {
    const order = readingOrder([
      { path: 'a.ts', status: 'M', content: "import { b } from './b';\nexport const a = () => b();\n" },
      { path: 'b.ts', status: 'M', content: "import { a } from './a';\nexport const b = () => a();\n" },
    ]);
    expect(order.get('a.ts')).toMatchObject({ layer: 1, why: expect.stringContaining('use each other') });
    expect(order.get('b.ts')?.layer).toBe(1);
  });

  it('follows Java imports and pairs a test in src/test with its class in src/main', () => {
    expect(ordered([
      { path: 'src/main/java/x/Foo.java', status: 'M', content: 'package x;\nimport x.model.Bar;\nclass Foo { int run() { return new Bar().value(); } }\n' },
      { path: 'src/main/java/x/model/Bar.java', status: 'M', content: 'package x.model;\npublic class Bar { public int value() { if (true) { return 1; } return 0; } }\n' },
      { path: 'src/test/java/x/FooTest.java', status: 'M', content: 'package x;\nclass FooTest { void runs() { new Foo().run(); } }\n' },
    ])).toEqual(['1 src/main/java/x/Foo.java', '1 src/test/java/x/FooTest.java', '2 src/main/java/x/model/Bar.java']);
  });

  it('reads the imports of a Svelte component from its script block', () => {
    expect(ordered([
      { path: 'ui/store.ts', status: 'M', content: 'export const count = 1;\n' },
      { path: 'ui/View.svelte', status: 'M', content: "<script lang=\"ts\">\n  import { count } from './store';\n</script>\n<p>{count}</p>\n" },
    ])).toEqual(['1 ui/View.svelte', '2 ui/store.ts']);
  });

  it('works out nothing for a pull request above the file limit', () => {
    const files = Array.from({ length: ORDER_FILE_LIMIT + 1 }, (_, index): OrderInput => ({ path: `f${index}.ts`, status: 'M', content: '' }));
    expect(readingOrder(files).size).toBe(0);
  });
});
