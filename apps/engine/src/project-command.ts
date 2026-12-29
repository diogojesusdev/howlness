import { insideWritable, normalizeTaintPath, type TaintContext } from './taint.js';
import { isRiskyCommand, readsOnly, simpleCommands } from './read-only-command.js';

/**
 * Whether a shell command is ordinary project work (its tests, type check, linter, formatter, build or dev server) in the
 * session's own folders, so the `auto` approval mode runs it without asking the classifier (ADR-0095). The classifier
 * never sees what such a script does, only its name, so asking about `npm test` cost a wait and decided nothing.
 *
 * It is an allow list like `isReadOnlyCommand`: anything it does not know is judged. Installs, commits, pushes and
 * arbitrary scripts are left out on purpose: they download code, or the user may have said not to do them.
 */

const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
/** Script names that say they check, build or serve the project. */
const SCRIPT = /^(?:tests?|checks?|lint|type-?check|types|tsc|build|compile|format|fmt|unit|e2e|integration|verify|coverage|dev|start|serve|preview|watch|storybook|vitest|jest|playwright|eslint|prettier|svelte-check)(?:$|[:._-])/i;
/** A script whose name says it reaches further than the project, whatever it starts with (`build:deploy`, `test:prod`). */
const SCRIPT_REACHES_OUT = /deploy|publish|release|push|prod|upload|migrat|seed|drop|reset|clean|delete|remove|install|sync|secret|token/i;

const TOOLS = new Set([
  'tsc', 'vue-tsc', 'svelte-check', 'vitest', 'jest', 'mocha', 'eslint', 'prettier', 'stylelint', 'biome',
  'pytest', 'mypy', 'ruff', 'black', 'flake8',
]);
/** Programs with many jobs: only these ones, and for the build tools every goal on the line has to be one of them. */
const SUBCOMMANDS: Record<string, ReadonlySet<string>> = {
  cargo: new Set(['test', 'build', 'check', 'clippy', 'fmt']),
  go: new Set(['test', 'build', 'vet', 'fmt']),
  dotnet: new Set(['test', 'build', 'format']),
};
const BUILD_GOALS = new Set(['test', 'compile', 'test-compile', 'verify', 'package', 'build', 'check', 'assemble', 'classes']);
const BUILD_TOOLS = new Set(['mvn', 'mvnw', 'gradle', 'gradlew']);

const programName = (word: string): string => word.replace(/^\.[\\/]/, '').toLowerCase().replace(/\.(?:cmd|exe|bat)$/, '');
const isFlag = (word: string): boolean => word.startsWith('-');

function projectWork(words: string[], hasLocalTool: (name: string) => boolean): boolean {
  const name = programName(words[0]!);
  const args = words.slice(1);
  const plain = args.filter((arg) => !isFlag(arg));
  if (TOOLS.has(name)) return true;
  if (PACKAGE_MANAGERS.has(name)) {
    // Options before the command change where or how it runs (`--prefix`, `-C`): those are judged.
    if (args[0] === 'test' || args[0] === 't') return true;
    const script = args[0] === 'run' || args[0] === 'run-script' ? args[1] : undefined;
    return !!script && SCRIPT.test(script) && !SCRIPT_REACHES_OUT.test(script);
  }
  // `npx` downloads what the project does not have, so the tool has to be installed in it already.
  if (name === 'npx' || name === 'bunx') return !!args[0] && TOOLS.has(args[0]) && hasLocalTool(args[0]);
  if (/^(?:python|python3|py)$/.test(name)) return args[0] === '-m' && /^(?:pytest|unittest|mypy|ruff|black|flake8)$/.test(args[1] ?? '');
  if (BUILD_TOOLS.has(name)) return plain.length > 0 && plain.every((goal) => BUILD_GOALS.has(goal.split(':').pop()!));
  if (name === 'mkdir') return plain.length > 0;
  return SUBCOMMANDS[name]?.has(args[0] ?? '') ?? false;
}

/** The paths a word may name: itself and the value of `--option=value`. Only absolute, home and climbing ones can leave the folder. */
const leavingPaths = (word: string): string[] => [word, word.slice(word.indexOf('=') + 1)]
  .filter((part) => /^(?:[a-z]:|[\\/~])/i.test(part) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(part));

export function isProjectCommand(
  command: string,
  context: TaintContext,
  mentionsSecret: (text: string) => boolean,
  hasLocalTool: (name: string) => boolean,
): boolean {
  const commands = simpleCommands(command);
  if (!commands?.length) return false;
  let at = normalizeTaintPath(context.cwd);
  const inside = (target: string): boolean => !target.startsWith('~') && insideWritable(normalizeTaintPath(target, at), context.cwd, context.writableDirs);
  return commands.every((words) => {
    if (isRiskyCommand(words, mentionsSecret)) return false;
    const name = words[0]!.toLowerCase();
    if (name === 'cd' || name === 'set-location') {
      if (words.length !== 2 || !inside(words[1]!)) return false;
      at = normalizeTaintPath(words[1]!, at);
      return true;
    }
    if (readsOnly(words)) return true;
    return projectWork(words, hasLocalTool) && words.slice(1).every((word) => leavingPaths(word).every(inside));
  });
}
