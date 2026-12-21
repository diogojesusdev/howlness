import type { BuiltinSkill } from './builtin.js';

/**
 * Adapted from the legacy tool's `new-java-conventions` skill, with the team-
 * specific parts removed (its platform names, its logging library, its claim
 * that the build enforces every rule, its Java version). The OpenSpec Apply,
 * Code review and Code quality stages point at it for .java files only.
 */
const JAVA_CONVENTIONS = `# Java conventions

A compact rule set with rule IDs for Java code. \`COD-*\` are code rules, \`STR-*\` structure rules, \`STY-*\` style rules.

- **The repo wins.** When the repo has its own conventions (Checkstyle, PMD, Spotless, ArchUnit, an \`.editorconfig\`, CONTRIBUTING or a style guide), follow those first; these rules fill the gaps. Never reformat code you did not change.
- **Writing code:** follow every rule below in the code you write or change.
- **Reviewing code:** flag each violation in new code as \`<ID>: <file>:<line> — <what> → <fix>\`. \`COD-*\` and \`STR-*\` are blocking when the repo's build or architecture tests enforce them, otherwise they are strong suggestions; \`STY-*\` are suggestions.
- Only Java: do not apply these rules to TypeScript, HTML, CSS, Kotlin or other languages.

## Code rules

| ID | Rule | Fix |
|---|---|---|
| COD-01 | No empty \`List.of()\` / \`Set.of()\` / \`Map.of()\` where the repo prefers the \`Collections\` constants | \`Collections.emptyList()/emptySet()/emptyMap()\` |
| COD-02 | Constants (\`static final\`) are \`UPPER_SNAKE_CASE\` | rename |
| COD-03 | Field order: static final → static → instance final → instance mutable; inside each group public → protected → package → private | reorder |
| COD-04 | No inline fully-qualified types | import + simple name |
| COD-05 | No \`Collectors.toList()\` (Java 16+) | \`Stream.toList()\` |
| COD-06 | No \`Arrays.stream(...)\` for a fixed list of values | \`Stream.of(...)\` |
| COD-07 | No \`new AbstractMap.SimpleEntry/SimpleImmutableEntry\` | \`Map.entry(k, v)\` (no nulls) |
| COD-08 | No \`new BigDecimal(double)\` | \`BigDecimal.valueOf(double)\` |
| COD-09 | No \`System.out\` / \`System.err\` / \`printStackTrace()\` | a \`private static final\` logger of the repo's logging library |
| COD-10 | No identity lambda \`x -> x\` | \`Function.identity()\` |
| COD-11 | Methods and fields have an explicit \`public\`/\`protected\`/\`private\` (no package-private). Not checked: constructors, interface members, test methods and lifecycle methods, and injected test fields | add the modifier |
| COD-12 | No \`final\` on parameters, catch parameters or local variables (keep it for constants and fields) | remove \`final\` |
| COD-13 | No \`@InjectMocks\` | build the class under test in \`@BeforeEach\`: \`new MyService(dep, ...)\` |
| COD-14 | Mockito \`lenient()\` only inside \`@BeforeEach\` | strict stubs in the test or \`@Nested\` class |

## Structure rules

\`STR-01\`..\`05\` apply only when the repo uses the boundary/control/entity (BCE) package layout: \`boundary\` (API in and out), \`control\` (logic, clients), \`entity\` (domain). The others apply everywhere. \`STR-06\` and \`STR-07\` are for test code only; the rest for production code.

| ID | Rule | Fix |
|---|---|---|
| STR-01 | \`*Resource\`, \`*Dto\`, \`*Request\`, \`*Response\` live in \`..boundary..\` | move |
| STR-02 | \`*Service\`, \`*Client\`, \`*ClientExceptionMapper\` live in \`..control..\` | move |
| STR-03 | \`entity\` does not use \`control\` types; it may use \`boundary\` types only inside static \`from*\`/\`of*\` factory methods | move the mapping into a factory or into control |
| STR-04 | \`control\` uses only boundary data types (\`*Dto\`/\`*Request\`/\`*Response\`), never resources or other boundary logic | depend on DTOs only |
| STR-05 | \`boundary\`, \`control\`, \`entity\` are flat: no sub-packages | flatten |
| STR-06 | Test methods are named \`should_expectedOutcome_when_condition\` (\`_when_\` part optional) when the repo uses that style; methods implementing an interface are exempt | rename |
| STR-07 | Every \`@Nested\` test class has \`@DisplayName("methodUnderTest")\` | add the annotation |
| STR-08 | No field injection (\`@Inject\`/\`@Autowired\` on fields) | constructor injection |
| STR-09 | Application-scoped / singleton beans are stateless: non-static fields are \`final\`, set in the constructor | make them final |
| STR-10 | No class names ending in \`Impl\`, \`Manager\`, \`Creator\` | name it after its responsibility |
| STR-11 | No interface with exactly one implementation (unless a framework needs it) | delete it, use the class |

## Style rules

Use what the repo's Java version offers (\`var\`, records, pattern matching, switch expressions, text blocks, sealed types) where it simplifies the code.

| ID | Rule |
|---|---|
| STY-01 | Prefer records over classes with only final fields; use factory methods instead of passing \`null\` |
| STY-02 | Unchecked exceptions only; throw specific \`RuntimeException\` subclasses, never \`Exception\`/\`RuntimeException\` directly |
| STY-03 | Use the \`Factory\`/\`Builder\` suffix only for real factory or builder patterns |
| STY-04 | No \`get\` prefix on accessors of records and value types; use record style (\`configuration()\`) |
| STY-05 | Short methods; extract cohesive logic into well-named methods; no empty delegates |
| STY-06 | No multi-statement lambdas: use a method reference or extract a helper; extract inline predicates (\`.filter(this::isSkillFile)\`) |
| STY-07 | Prefer the Stream API over loops that build collections; avoid \`forEach\` with side effects |
| STY-08 | Prefer \`List.of\` over arrays or \`new ArrayList<>()\` for fixed data; avoid needless intermediate collections |
| STY-09 | Text blocks instead of string concatenation; named constants for repeated literals |
| STY-10 | Enums instead of strings for finite value sets |
| STY-11 | try-with-resources instead of a manual \`close()\` |
| STY-12 | Extract complex boolean conditions into named predicates; extract duplicated calculations |
| STY-13 | Remove unused imports |
| STY-14 | KISS / YAGNI: the simplest solution, no speculative features or extension points |
| STY-15 | Javadoc and comments only for the "why"; never restate the code |
| STY-16 | Tests: an exception assertion wraps exactly one call (the one under test); setup goes before it |
| STY-17 | The most restrictive modifier that works: \`private\` by default; \`protected\`/\`public\` only when another class really uses the member (check the usages before flagging) |

## Review scope (reviewers only)

Report only **new code**: lines added or changed against the base branch. Never report code that was already there.

1. Diff against the merge-base with rename detection: \`git diff -U0 -M --find-renames=20% <base>...<head> -- '*.java'\`, plus \`git diff -U0 -- '*.java'\` for uncommitted work. Use the \`+\` line ranges as the new lines. Run it once for the whole branch and read the per-file hunks from that output: with a single-file pathspec git cannot see a rename source and shows the whole file as new.
2. Moved or renamed files: only the lines in the diff are new. A pure rename (100% similarity) has no new lines, so content rules (\`COD-*\`, \`STY-*\`, \`STR-06/07\`) are not reported for it.
3. Exception: rules the move itself causes (\`STR-01\`, \`STR-02\`, \`STR-05\`: the package) are new violations. Report them once per moved class and say "moved".
4. A file git shows as added whose content matches a deleted file in the same diff is a move git missed: compare both versions (\`git diff -M30% --find-copies-harder\`), then apply rule 2.
5. Structure rules are judged on the whole class, but only reported when the violating member or class is new or moved.
6. Say which base ref and commit you compared against.

## Reviewer output

List only the violations in new code, grouped by ID, code and structure rules first. When there are none: "No convention violations."`;

export const JAVA_CONVENTIONS_SKILL: BuiltinSkill = {
  name: 'java-conventions',
  description:
    'Compact Java rule set with rule IDs (code, structure, style). Use whenever writing, editing, refactoring or reviewing Java code or JUnit tests (.java files only): '
    + 'writers follow the rules, reviewers flag violations by rule ID, only in new code. The repo\'s own conventions win.',
  content: JAVA_CONVENTIONS,
};
