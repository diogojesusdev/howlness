import { BUILTIN_CHECKS, builtinCheck, expandCheckNames, type CheckCatalogEntry } from '@howlness/protocol';

/**
 * The built-in checks' prompts (ADR-0090). Each check runs as one read-only sub-agent with a fresh context, so its
 * prompt carries everything: what to check, how, and the answer block the combined report is built from. A feature
 * (OpenSpec) can supply its own prompts for the same checks through a check provider; these are the defaults.
 */

/** One check as the runner starts it. */
export interface CheckSpec {
  id: string;
  name: string;
  icon: string;
  /** The sub-agent's whole task. */
  prompt: string;
  /** Persona id; default `checker` (read-only, shell allowed). */
  preset?: string;
  skills?: string[];
  mcp?: string[];
  model?: string;
  effort?: string;
}

/** What a run checks, in the caller's words. */
export interface CheckTarget {
  /** Free text: "branch feature/x against main", "uncommitted changes", "PR #12", "src/auth". Default: the branch's changes. */
  target?: string;
  files?: string[];
  /** Anything the checks should know: the user's request, what changed, what to leave alone. */
  notes?: string;
}

export const DEFAULT_TARGET = 'the changes of the current branch against its default branch (find it with git, e.g. origin/HEAD), plus any uncommitted changes';

/** The answer block every check ends with; `parseCheckAnswer` reads it. */
export const CHECK_ANSWER_FORMAT = [
  'End your answer with this block, in exactly this shape (a combined report is built from it, so keep the labels):',
  '',
  'STATUS: PASS | FINDINGS | FAIL',
  'SUMMARY: <one or two sentences: what you checked and the overall result>',
  'FINDINGS:',
  '- [high|medium|low] <path:line> — <what is wrong and why it matters> — fix: <the smallest concrete fix>',
  'VERDICT: <only when the check asks for one>',
  'NOT VERIFIED: <what you could not check, or "nothing">',
  '',
  'STATUS is PASS when there is nothing worth fixing, FINDINGS when there is at least one finding, FAIL when you could not do the check at all (say why in SUMMARY).',
  'Severity: high = a bug, data loss, security hole or a broken build/test; medium = a real problem that should be fixed before merging; low = worth fixing, not blocking.',
  'One finding per line, ordered by severity. Name a real file and line you read; never a finding you did not confirm in the code.',
].join('\n');

const READ_ONLY_RULE = 'This is a read-only check. Do not edit, create, move or delete files, do not stage, commit or push, and do not start long-running servers you leave behind. '
  + 'Another session reads your report and decides what to fix. You may run read-only commands: git, builds, tests, linters, type checks.';

const GUIDES: Record<string, string> = {
  'code-review': [
    'Review the change as a senior engineer: correctness first, then risks (data loss, concurrency, error handling, edge cases), then missing or weak tests, then maintainability and fit with the code around it.',
    'Read the real files, not only the diff, and check the change against the repository\'s instruction files (AGENTS.md, CLAUDE.md, .github/copilot-instructions.md): a change that breaks one is a finding.',
    'End the block with VERDICT: APPROVE, APPROVE_WITH_CHANGES or REVISE.',
  ].join('\n'),
  'code-quality': [
    'Run the repository\'s own quality gates on the change and report what fails: its type checks, linters, formatters in check mode, unit tests and any static analysis it configures (look at package.json scripts, Makefile, CI workflows and the instruction files to find them).',
    'Run the narrowest command that covers the changed files first; widen only when that is how the repo runs it. A gate that fails on code this change did not touch is a low finding that says so.',
    'Then read the changed code for quality problems a gate would not catch: duplication, dead code, confusing names, functions doing too much, missing error handling. Report them; do not fix them.',
  ].join('\n'),
  'code-security': [
    'Review the change for security problems an attacker could use. Go through the OWASP Top 10 against the changed code and what it calls:',
    '- injection: SQL, shell commands built from input, path traversal, template and log injection;',
    '- broken authentication or authorization: a missing check, a check on the wrong object, trusting client-side data;',
    '- secrets: keys, tokens or passwords in code, config, tests, logs or error messages;',
    '- SSRF and unvalidated redirects or URLs; XSS and unsafe HTML; unsafe deserialization or eval;',
    '- insecure defaults and configuration: permissive CORS, disabled TLS checks, debug left on, world-writable files;',
    '- weak or home-made cryptography, predictable randomness for security uses;',
    '- dependencies the change adds or upgrades: known vulnerabilities (run the package manager\'s audit when there is one), unmaintained or typo-squatted packages.',
    'Severity follows exploitability: high = reachable by an untrusted user or leaks a secret; medium = needs another flaw or an insider; low = hardening.',
    'Only report what you can point at in the code. Say in NOT VERIFIED what you could not reach (a service you could not run, a dependency you could not audit).',
  ].join('\n'),
  'e2e-validation': [
    'Validate the change end to end, as a user would: find how the repository runs its product and its end-to-end tests (README, AGENTS.md, package.json scripts, CI workflows).',
    'Run the end-to-end or integration tests that cover the changed behaviour. When there are none, start the product and exercise the behaviour the change adds or fixes yourself (a browser tool when it has a UI), and stop what you started when you are done.',
    'Each failing scenario is a finding: what you did, what you expected, what happened. A product that will not start is STATUS: FAIL.',
  ].join('\n'),
};

/** The prompt of one built-in check on `target`. */
export function builtinCheckPrompt(check: CheckCatalogEntry, target: CheckTarget): string {
  const files = (target.files ?? []).map((file) => file.trim()).filter(Boolean);
  return [
    `You run one check of a parallel checks run: ${check.name}. ${check.summary}`,
    '',
    `What to check: ${target.target?.trim() || DEFAULT_TARGET}.`,
    ...(files.length ? [`Focus on these files: ${files.join(', ')}.`] : []),
    ...(target.notes?.trim() ? ['', 'Context from the session that started the run:', target.notes.trim()] : []),
    '',
    GUIDES[check.id] ?? '',
    '',
    READ_ONLY_RULE,
    'Stay on your own check: the other checks run beside you.',
    '',
    CHECK_ANSWER_FORMAT,
  ].join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** The built-in checks named (by id or name, legacy names expanded), in catalog order; names nobody knows come back in `unknown`. */
export function builtinCheckSpecs(names: readonly string[], target: CheckTarget): { checks: CheckSpec[]; unknown: string[] } {
  const wanted = expandCheckNames(names.map((name) => name.trim()).filter(Boolean));
  const unknown = wanted.filter((name) => !builtinCheck(name));
  const ids = new Set(wanted.map((name) => builtinCheck(name)?.id).filter(Boolean));
  const checks = BUILTIN_CHECKS.filter((check) => ids.has(check.id))
    .map((check) => ({ id: check.id, name: check.name, icon: check.icon, prompt: builtinCheckPrompt(check, target) }));
  return { checks, unknown };
}
