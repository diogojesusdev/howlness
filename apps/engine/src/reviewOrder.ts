/**
 * A suggested order to read the files of a pull request (ADR-0059), adapted from the pr-highlight VS Code extension:
 * specs and docs first (layer 0), then the changed code from the files that use the others down to what they use,
 * worked out from the imports between changed files. A file's template, style and test follow it, and whatever cannot
 * be placed (config, removed files, code that could not be read) comes last with no layer.
 */
import path from 'node:path';
import type { FileOrder } from '@howlness/protocol';

/** Above this many files nothing is worked out: the pull request keeps its path order. */
export const ORDER_FILE_LIMIT = 300;

export interface OrderInput {
  path: string;
  /** A: added, D: deleted, R: renamed, M: modified. */
  status: 'A' | 'D' | 'R' | 'M';
  /** The whole file at the head commit, when it could be read. */
  content?: string;
}

type Role = 'types' | 'logic' | 'orchestration' | 'test';
interface Node { path: string; role: Role; imports: string[] }

const SCRIPT = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.svelte', '.vue'];
const DOCS = /\.(?:md|mdx|markdown|adoc|rst)$/i;
const COMPANION = /\.(?:html?|css|scss|sass|less)$/i;

const ext = (file: string) => path.posix.extname(file);
export const isCode = (file: string): boolean => SCRIPT.includes(ext(file)) || file.endsWith('.java');
export const isTest = (file: string): boolean =>
  /(?:^|\/)(?:__tests__|tests?|src\/test)(?:\/|$)|(?:[.-](?:test|spec)|(?:Test|Tests|IT))\.[^.]+$/.test(file);

/** Comments and string contents blanked out, offsets kept, so a regex only sees code. */
export function maskSource(source: string): string {
  return source.replace(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/g, (token) => {
    const quoted = token[0] === '"' || token[0] === "'";
    const masked = token.replace(/[^\r\n]/g, ' ');
    return quoted ? token[0] + masked.slice(1, -1) + token[token.length - 1] : masked;
  });
}

/** What a script file imports: static and type imports, re-exports, `require` and dynamic `import()`. */
export function scriptImports(source: string, masked: string): string[] {
  const found = new Set<string>();
  const patterns = [
    /\bimport\s+(?:(?:type\s+)?(?:[\w$]+(?:\s*,\s*)?)?(?:\{[^}]*\}|\*\s+as\s+[\w$]+)?\s*from\s*)?((["'])[^"'\r\n]*\2)/g,
    /\bexport\s+(?:type\s+)?(?:\*?(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s+from\s*((["'])[^"'\r\n]*\2)/g,
    /\b(?:require|import)\s*\(\s*((["'])[^"'\r\n]*\2)\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of masked.matchAll(pattern)) {
      const start = match.index + match[0].lastIndexOf(match[1]!);
      const literal = source.slice(start + 1, start + match[1]!.length - 1);
      if (literal) found.add(literal);
    }
  }
  return [...found].sort();
}

/** The changed file a relative import names: `.js` may stand for `.ts`, and a folder for its index file. */
export function resolveScriptImport(file: string, specifier: string, files: ReadonlySet<string>): string | null {
  if (!specifier.startsWith('.')) return null;
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
  const extension = ext(target);
  const substituted = extension === '.js' || extension === '.jsx'
    ? [`${target.slice(0, -extension.length)}.ts`, `${target.slice(0, -extension.length)}.tsx`]
    : extension === '.mjs' ? [`${target.slice(0, -4)}.mts`] : extension === '.cjs' ? [`${target.slice(0, -4)}.cts`] : [];
  const candidates = extension && SCRIPT.includes(extension)
    ? [...substituted, target]
    : [target, ...SCRIPT.map((suffix) => target + suffix), ...SCRIPT.map((suffix) => `${target}/index${suffix}`)];
  return candidates.find((candidate) => files.has(candidate)) ?? null;
}

function javaTypes(files: readonly OrderInput[]): Map<string, string[]> {
  const names = new Map<string, string[]>();
  for (const file of files) {
    if (!file.path.endsWith('.java') || file.status === 'D') continue;
    const pkg = file.content ? /\bpackage\s+([\w.]+)\s*;/.exec(maskSource(file.content))?.[1] : undefined;
    const parts = file.path.slice(0, -5).split('/');
    const qualified = pkg ? [`${pkg}.${path.posix.basename(file.path, '.java')}`] : parts.map((_, index) => parts.slice(index).join('.'));
    for (const name of qualified) names.set(name, [...(names.get(name) ?? []), file.path]);
  }
  return names;
}

function javaImports(masked: string, types: ReadonlyMap<string, string[]>): string[] {
  const one = (name: string) => (types.get(name)?.length === 1 ? types.get(name)! : []);
  const found = new Set<string>();
  for (const match of masked.matchAll(/\bimport\s+(static\s+)?([\w.]+(?:\.\*)?)\s*;/g)) {
    const specifier = match[2]!;
    if (!match[1] && specifier.endsWith('.*')) {
      const prefix = specifier.slice(0, -1);
      for (const [name, paths] of types) if (name.startsWith(prefix) && !name.slice(prefix.length).includes('.') && paths.length === 1) found.add(paths[0]!);
      continue;
    }
    let name = specifier.replace(/\.\*$/, '');
    let resolved = one(name);
    while (!resolved.length && name.includes('.')) {
      name = name.slice(0, name.lastIndexOf('.'));
      resolved = one(name);
    }
    for (const file of resolved) found.add(file);
  }
  return [...found];
}

/** Types of the same package that a Java file names without importing them. */
function javaPackageReferences(masked: string, file: string, types: ReadonlyMap<string, string[]>): string[] {
  const pkg = /\bpackage\s+([\w.]+)\s*;/.exec(masked)?.[1];
  if (!pkg) return [];
  const prefix = `${pkg}.`;
  const words = new Set(masked.replace(/\b(?:package|import)\s+[^;]*;/g, '').match(/\b[\w$]+\b/g) ?? []);
  return [...types].filter(([name, paths]) => name.startsWith(prefix) && !name.slice(prefix.length).includes('.')
    && paths.length === 1 && paths[0] !== file && words.has(name.slice(prefix.length))).map(([, paths]) => paths[0]!);
}

function collapseBlocks(masked: string): string {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < masked.length; index += 1) {
    if (masked[index] === '{') {
      if (depth === 0) parts.push(masked.slice(start, index), '{}');
      depth += 1;
    } else if (masked[index] === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0) start = index + 1;
    }
  }
  return depth ? masked : parts.join('') + masked.slice(start);
}

function scriptTypesOnly(masked: string): boolean {
  let rest = masked.replace(/\bimport\s+(?:(?:type\s+)?(?:[\w$]+(?:\s*,\s*)?)?(?:\{[^}]*\}|\*\s+as\s+[\w$]+)?\s*from\s*)?(["'])[^"'\r\n]*\1\s*;?/g, '');
  const typeReexports = /\bexport\s+type\s+\{/.test(rest);
  rest = collapseBlocks(rest.replace(/\bexport\s+type\s+\{[^}]*\}\s+from\s*(["'])[^"'\r\n]*\1\s*;?/g, ''));
  if (!typeReexports && !/\b(?:interface|type|enum)\b/.test(rest)) return false;
  rest = rest.replace(/(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:interface\s+[\w$]+(?:<[^>]*>)?(?:\s+extends\s+[^{}]+)?\s*\{\}\s*;?|(?:const\s+)?enum\s+[\w$]+\s*\{\}\s*;?|type\s+[\w$]+(?:<[^>]*>)?\s*=[\s\S]*?(?:;|(?=\r?\n\s*(?:export|declare|interface|type|const|let|var|function|class)\b)|$))/g, '');
  return !rest.trim();
}

function javaTypesOnly(masked: string): boolean {
  if (/\b(?:interface|record|enum)\s+\w+/.test(masked)) {
    const body = masked.replace(/\brecord\s+\w+\s*(?:<[^>]*>)?\s*\([^)]*\)/g, 'record Data');
    return !/\b(?:return|throw|new|if|for|while|switch|try|synchronized)\b/.test(body)
      && !/\b\w+\s*\([^)]*\)\s*(?:throws\s+[^{}]+)?\{|\{[^{}]*\{/.test(body);
  }
  const name = /\bclass\s+(\w+)/.exec(masked)?.[1];
  if (!name) return false;
  const noAccessors = masked.replace(/\b(?:public|protected)\s+(?:[\w.<>,?[\]]+\s+)?(?:get\w+|is\w+|set\w+)\s*\([^)]*\)\s*\{\s*(?:return\s+(?:this\.)?\w+\s*;|(?:this\.)?\w+\s*=\s*\w+\s*;)\s*\}/g, '');
  const noConstructors = noAccessors.replace(new RegExp(`\\b${name}\\s*\\([^)]*\\)\\s*\\{\\s*(?:(?:this\\.)?\\w+\\s*=\\s*\\w+\\s*;\\s*)*\\}`, 'g'), '');
  return !/\([^;{}]*\)\s*\{|\b(?:new|throw)\b|\{[^{}]*\{/.test(noConstructors);
}

function roleOf(file: OrderInput, masked: string, imports: readonly string[]): Role {
  if (isTest(file.path)) return 'test';
  if (file.path.endsWith('.java') ? javaTypesOnly(masked) : scriptTypesOnly(masked)) return 'types';
  return imports.length >= 3 ? 'orchestration' : 'logic';
}

/** Strongly connected parts of the import graph (Tarjan): files that import each other share a layer. */
function components(nodes: ReadonlyMap<string, Node>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const active = new Set<string>();
  const found: string[][] = [];
  const visit = (file: string): void => {
    index.set(file, index.size);
    low.set(file, index.get(file)!);
    stack.push(file);
    active.add(file);
    for (const next of nodes.get(file)!.imports) {
      if (!nodes.has(next)) continue;
      if (!index.has(next)) {
        visit(next);
        low.set(file, Math.min(low.get(file)!, low.get(next)!));
      } else if (active.has(next)) low.set(file, Math.min(low.get(file)!, index.get(next)!));
    }
    if (low.get(file) !== index.get(file)) return;
    const part: string[] = [];
    let member: string;
    do {
      member = stack.pop()!;
      active.delete(member);
      part.push(member);
    } while (member !== file);
    found.push(part.sort());
  };
  for (const file of nodes.keys()) if (!index.has(file)) visit(file);
  return found;
}

const base = (file: string) => file.slice(file.lastIndexOf('/') + 1);

/** The name a file shares with its companions: `a.component` for `a.component.ts`, `.html`, `.spec.ts`; `Foo` for `FooTest.java`. */
function stem(file: string): string {
  const name = base(file);
  const bare = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name;
  return file.endsWith('.java') ? bare.replace(/(?:Test|Tests|IT)$/, '') : bare.replace(/[.-](?:spec|test)$/, '');
}

/** The folder a test would sit beside its code in: `src/test/java/x` mirrors `src/main/java/x`, `__tests__` its parent. */
function mirrored(dir: string): string {
  return dir.replace(/(^|\/)src\/test(\/|$)/, '$1src/main$2').replace(/\/(?:__tests__|tests?)$/, '');
}

/**
 * The ranked code file a template, style or test belongs to: the same name in the same folder. A test may also sit in
 * the mirrored test folder, or anywhere when only one code file has its name.
 */
function mainOf(file: string, mains: readonly string[], test: boolean): string | null {
  const own = stem(file);
  const same = mains.filter((main) => main !== file && stem(main) === own);
  const dir = path.posix.dirname(file);
  const beside = same.find((main) => path.posix.dirname(main) === dir);
  if (beside || !test) return beside ?? null;
  return same.find((main) => path.posix.dirname(main) === mirrored(dir)) ?? (same.length === 1 ? same[0]! : null);
}

/** The reading order of the changed files, by path; empty above `ORDER_FILE_LIMIT` files. */
export function readingOrder(files: readonly OrderInput[]): Map<string, FileOrder> {
  if (!files.length || files.length > ORDER_FILE_LIMIT) return new Map();
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  const present = new Set(files.filter((file) => file.status !== 'D').map((file) => file.path));
  const types = javaTypes(sorted);
  const readable = sorted.filter((file) => file.status !== 'D' && file.content !== undefined && isCode(file.path));
  const nodes = new Map<string, Node>();
  for (const file of readable) {
    // A Svelte or Vue component imports in its script blocks; its markup is not code.
    const component = /\.(?:svelte|vue)$/.test(file.path);
    const source = component ? [...file.content!.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1]).join('\n') : file.content!;
    const masked = maskSource(source);
    const imports = file.path.endsWith('.java')
      ? [...javaImports(masked, types), ...javaPackageReferences(masked, file.path, types)]
      : scriptImports(source, masked).map((specifier) => resolveScriptImport(file.path, specifier, present)).filter((found): found is string => !!found);
    const unique = [...new Set(imports)].sort();
    nodes.set(file.path, { path: file.path, role: component && !isTest(file.path) ? (unique.length >= 3 ? 'orchestration' : 'logic') : roleOf(file, masked, unique), imports: unique });
  }
  const usedBy = new Map<string, string[]>();
  for (const node of nodes.values()) for (const used of node.imports) usedBy.set(used, [...(usedBy.get(used) ?? []), node.path]);

  // Production code is peeled from the files nothing changed uses: coordinating files first, then the ones that use
  // other changed files, then the rest, types last; a file comes after every changed file that uses it.
  const production = new Map([...nodes].filter(([, node]) => node.role !== 'test'));
  const parts = components(production);
  const partOf = new Map(parts.flatMap((part, at) => part.map((file) => [file, at] as const)));
  const dependencies = parts.map(() => new Set<number>());
  const incoming = parts.map(() => 0);
  for (const node of production.values()) {
    for (const used of node.imports) {
      const from = partOf.get(node.path)!;
      const to = partOf.get(used);
      if (to === undefined || from === to || dependencies[from]!.has(to)) continue;
      dependencies[from]!.add(to);
      incoming[to]! += 1;
    }
  }
  const priority = (at: number) => Math.min(...parts[at]!.map((file) => {
    const node = production.get(file)!;
    return node.role === 'orchestration' ? 0 : node.role === 'types' ? 3 : node.imports.some((used) => production.has(used)) ? 1 : 2;
  }));
  const layers = new Map<string, number>();
  const left = new Set(parts.map((_, at) => at));
  let layer = 0;
  while (left.size) {
    const ready = [...left].filter((at) => incoming[at] === 0);
    if (!ready.length) break;
    const first = Math.min(...ready.map(priority));
    layer += 1;
    for (const at of ready.filter((part) => priority(part) === first)) {
      left.delete(at);
      for (const file of parts[at]!) layers.set(file, layer);
      for (const used of dependencies[at]!) incoming[used]! -= 1;
    }
  }

  const mains = [...production.keys()];
  const companions = new Map<string, string[]>();
  const placed = new Map<string, Omit<FileOrder, 'rank'>>();
  const orphanTests: string[] = [];
  for (const file of sorted) {
    if (file.status === 'D') {
      placed.set(file.path, { layer: null, why: 'Removed: there is nothing to read at the head.', uses: [], usedBy: [] });
      continue;
    }
    if (DOCS.test(file.path)) {
      placed.set(file.path, { layer: 0, why: 'Specs and docs come first: they say what the change is for.', uses: [], usedBy: [] });
      continue;
    }
    const node = nodes.get(file.path);
    const test = isTest(file.path) && isCode(file.path);
    const partner = COMPANION.test(file.path) || test ? mainOf(file.path, mains, test) : null;
    if (partner) {
      companions.set(partner, [...(companions.get(partner) ?? []), file.path]);
      placed.set(file.path, { layer: null, why: `Read with ${base(partner)}.`, uses: node?.imports ?? [], usedBy: [] });
      continue;
    }
    if (node?.role === 'test') {
      orphanTests.push(file.path);
      continue;
    }
    if (!node) {
      placed.set(file.path, { layer: null, why: isCode(file.path) ? 'Could not read this file at the head commit, so it was not placed.' : 'Not code or docs, so it was not placed.', uses: [], usedBy: [] });
      continue;
    }
    const at = layers.get(file.path)!;
    const part = parts[partOf.get(file.path)!]!;
    const callers = (usedBy.get(file.path) ?? []).filter((caller) => production.has(caller)).sort();
    const earlier = callers.filter((caller) => layers.get(caller)! < at);
    // The tip lists what a file uses and is used by, so the reason does not name them again.
    const why = part.length > 1 || node.imports.includes(file.path) ? 'It and other changed files use each other, so they share a layer.'
      : earlier.length ? 'Read it after the changed files that use it.'
        : node.role === 'types' ? 'Types and data only: read after the code that uses them.'
          : node.imports.length ? 'Start here, then read the changed files it uses.'
            : 'Uses no other changed file.';
    placed.set(file.path, { layer: at, why, uses: node.imports, usedBy: callers });
  }
  for (const file of orphanTests) {
    placed.set(file, { layer: layer + 1, why: 'A test: read it after the code it checks.', uses: nodes.get(file)!.imports, usedBy: [] });
  }
  for (const [main, list] of companions) for (const file of list) placed.get(file)!.layer = placed.get(main)!.layer;

  // One total order: by layer (unplaced last), then path, with each file's companions right after it.
  const companionSet = new Set([...companions.values()].flat());
  const heads = [...placed.keys()].filter((file) => !companionSet.has(file))
    .sort((a, b) => (placed.get(a)!.layer ?? Infinity) - (placed.get(b)!.layer ?? Infinity) || a.localeCompare(b));
  const result = new Map<string, FileOrder>();
  for (const file of heads) {
    for (const member of [file, ...(companions.get(file) ?? []).sort()]) result.set(member, { ...placed.get(member)!, rank: result.size });
  }
  return result;
}
