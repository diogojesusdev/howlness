/**
 * Whether a shell command plainly only reads, so the `auto` approval mode runs it without asking the classifier
 * (ADR-0069). It is an allow list, read conservatively for bash and PowerShell alike: a command, option or piece of
 * syntax it does not know makes the answer "no", which costs a check and never lets a write through.
 */

/** Programs that only read, whatever their arguments (secrets and network paths are refused before this). */
const PLAIN = new Set([
  'cd', 'pwd', 'ls', 'dir', 'echo', 'wc', 'stat', 'du', 'df', 'basename', 'dirname', 'realpath', 'whoami', 'uname', 'which', 'where', 'true',
  'cmp', 'diff', 'grep', 'egrep', 'fgrep',
  'set-location', 'get-location', 'get-childitem', 'gci', 'get-item', 'test-path', 'resolve-path', 'select-string', 'select-object', 'measure-object', 'out-string',
]);
/** Programs that print a file: a wildcard could reach a file the secret check cannot see, so none is accepted. */
const PRINTS_FILE = new Set(['cat', 'cut', 'nl', 'head', 'tail', 'type', 'get-content', 'gc']);

const GIT_READS = new Set(['status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'blame', 'describe', 'shortlog', 'merge-base', 'rev-list', 'grep', 'cat-file']);
const GIT_BRANCH_LISTS = /^(?:-a|-r|-v|-vv|-l|--list|--all|--remotes|--show-current|--sort=[\w:-]+|--format=.*)$/;

/** The words of each simple command, or null when the text holds anything beyond plain words, quotes and separators. */
export function simpleCommands(command: string): string[][] | null {
  // Typographic quotes are quotes to PowerShell and plain text to bash; an escaped quote moves where a string ends.
  if (/[\u2018-\u201f]|\\["'\r\n]/.test(command)) return null;
  const out: string[][] = [];
  let words: string[] = [];
  let word: string | null = null;
  const endWord = () => { if (word !== null) words.push(word); word = null; };
  const endCommand = () => { endWord(); if (words.length) out.push(words); words = []; };
  // Throwing output away is not a write.
  const text = command.replace(/(^|\s)(?:2>&1|[12&]?>\s?(?:\/dev\/null|\$null))(?=\s|$|[;|&])/g, '$1');
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (char === "'" || char === '"') {
      const end = text.indexOf(char, index + 1);
      if (end < 0) return null;
      const body = text.slice(index + 1, end);
      if (char === '"' && /[$`]/.test(body)) return null;
      word = (word ?? '') + body;
      index = end;
    } else if (char === ' ' || char === '\t') endWord();
    else if (char === ';' || char === '\n' || char === '\r') endCommand();
    else if (char === '|') { if (text[index + 1] === '|') index += 1; endCommand(); }
    else if (char === '&') { if (text[index + 1] !== '&') return null; index += 1; endCommand(); }
    else if (/[<>$`(){}]/.test(char) || (char === '#' && word === null)) return null;
    else word = (word ?? '') + char;
  }
  endCommand();
  return out;
}

function gitReads(args: string[]): boolean {
  let at = 0;
  while (at < args.length) {
    if (args[at] === '--no-pager') at += 1;
    else if (args[at] === '-C') at += 2;
    else break;
  }
  const sub = args[at] ?? '';
  const rest = args.slice(at + 1);
  // Options that write a file or run a program; git accepts shortened long options, so the prefixes count.
  if (rest.some((arg) => /^--(?:ou|ex|te|op)/.test(arg))) return false;
  if (sub === 'grep' && rest.some((arg) => /^-\w*O/.test(arg))) return false;
  if (GIT_READS.has(sub)) return true;
  if (sub === 'branch') return rest.every((arg) => GIT_BRANCH_LISTS.test(arg));
  if (sub === 'tag') return rest.length === 0 || (rest.length === 1 && /^(?:-l|--list)$/.test(rest[0]!));
  if (sub === 'remote') return rest.length === 0 || (rest.length === 1 && rest[0] === '-v');
  if (sub === 'stash' || sub === 'worktree') return rest[0] === 'list';
  return false;
}

/** Whether one simple command only reads. */
export function readsOnly(words: string[]): boolean {
  const name = words[0]!.toLowerCase();
  const args = words.slice(1);
  if (PLAIN.has(name)) return true;
  if (PRINTS_FILE.has(name)) return !args.some((arg) => /[*?[\]]/.test(arg));
  if (name === 'git') return gitReads(args);
  if (name === 'rg') return !args.some((arg) => /^--(?:pre|hostname)/.test(arg));
  if (name === 'find') return !args.some((arg) => /^-(?:exec|ok|delete|fprint|fls)/.test(arg));
  if (name === 'sort') return args.every((arg) => !arg.startsWith('-') || /^-(?:[bdfghnrsuV]+|k[\d.,bdfghnr]+)$/.test(arg));
  if (name === 'uniq') return args.every((arg) => /^-[cdiu]+$/.test(arg));
  if (name === 'sed') return args[0] === '-n' && /^\d+(?:,(?:\d+|\$))?p$/.test(args[1] ?? '') && args.slice(2).every((arg) => !arg.startsWith('-') && !/[*?[\]]/.test(arg));
  if (name === 'date') return args.every((arg) => arg.startsWith('+'));
  if (/^(?:node|npm|npx|python|python3|git|java|go|cargo|dotnet)$/.test(name)) return args.length === 1 && args[0] === '--version';
  return false;
}

/** A network path (opening one signs in to that machine), a PowerShell drive such as `env:`, a credential folder, or a wildcard over dot files. */
const RISKY_WORD = /^(?:\\\\|\/\/)|(?:^|[=,:])(?:env|function|variable|cert|hk\w+|registry|microsoft\.\w+[\w.\\]*):|(?:^|[\\/])\.(?:ssh|aws|gnupg|azure|kube|docker)(?:$|[\\/])|(?:^|[\\/])\.[^\\/]*[*?[]/i;

/** Whether a simple command names a secret, a credential folder or a network path in any of its words. */
export const isRiskyCommand = (words: string[], mentionsSecret: (text: string) => boolean): boolean => words.some((word) => RISKY_WORD.test(word)
  // `HEAD:.env`, `.e\nv` and `*.pem` name the file as much as the plain name does.
  || [word, word.replace(/\\/g, ''), word.replace(/[*?]/g, ''), ...word.split(/[:,=]/)].some(mentionsSecret));

export function isReadOnlyCommand(command: string, mentionsSecret: (text: string) => boolean): boolean {
  const commands = simpleCommands(command);
  if (!commands?.length) return false;
  return commands.every((words) => readsOnly(words) && !isRiskyCommand(words, mentionsSecret));
}
