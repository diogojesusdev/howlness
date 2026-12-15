import type { CustomStage, CustomStageExport, OpenSpecStep } from '@howlness/protocol';
import { FEATURE_ENV_EXAMPLE } from './feature-env.js';
import { STAGES, STEP_NAMES, type StageDef } from './stages.js';

/**
 * User-defined stages (Phase 4.4). A custom stage is a prompt template that
 * starts a tagged session exactly like a built-in stage: same skill
 * resolution, template variables, follow-up prompt, gates and clash rules.
 * `check: true` makes it a code check (Checks strip, stale when the code
 * changes). They live in the settings library (`settings.openspec.customStages`,
 * every folder) and per folder (`OpenSpecScopeSettings.customStages`); a folder
 * stage replaces a library stage of the same name. Built-in names are reserved.
 *
 * MAI Workstation's SonarQube and Local env stages ship as importable
 * examples (`EXAMPLE_STAGES`), not built-ins: they encode one team's set-up.
 * SonarQube also ships as an optional check a folder can turn on (shipped.ts).
 */

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

export const CUSTOM_LIMITS = { name: 40, words: 8, word: 40, skill: 80, preset: 80, task: 20_000, context: 4000, icon: 8, stages: 50, mcp: 5, mcpName: 64 };
const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._+&-]*$/;
const WORD = /^[a-z0-9][a-z0-9-]*$/;
const SKILL = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MCP_NAME = /^[A-Za-z0-9_-]+$/;

/** Stage names a custom stage cannot take (the built-ins, hidden ones included, and the feature's own extras). */
export const RESERVED_STAGE_NAMES = new Set([...STAGES.map((stage) => stage.name.toLowerCase()), 'summary']);

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const optionalText = (value: unknown, max: number, what: string): string | null => {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw fail(`${what} must be text`);
  const text = value.trim();
  if (text.length > max) throw fail(`${what} is longer than ${max} characters`);
  return text || null;
};

/** One custom stage, cleaned; throws 400 with the reason when it is not valid. */
export function validateCustomStage(raw: unknown): CustomStage {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw fail('A custom stage must be an object');
  const input = raw as Record<string, unknown>;
  const name = typeof input.name === 'string' ? input.name.replace(/\s+/g, ' ').trim() : '';
  if (!name) throw fail('A custom stage needs a name');
  if (name.length > CUSTOM_LIMITS.name) throw fail(`The stage name "${name}" is longer than ${CUSTOM_LIMITS.name} characters`);
  if (!NAME.test(name)) throw fail(`The stage name "${name}" may only use letters, digits, spaces and . _ + & -`);
  if (RESERVED_STAGE_NAMES.has(name.toLowerCase())) throw fail(`"${name}" is a built-in stage: pick another name`);
  const step = input.step === undefined ? 'Apply' : input.step;
  if (typeof step !== 'string' || !STEP_NAMES.includes(step as OpenSpecStep)) throw fail(`${name}: step must be one of ${STEP_NAMES.join(', ')}`);
  const task = typeof input.task === 'string' ? input.task.trim() : '';
  if (!task) throw fail(`${name}: the prompt template (task) is empty`);
  if (task.length > CUSTOM_LIMITS.task) throw fail(`${name}: the prompt template is longer than ${CUSTOM_LIMITS.task} characters`);
  const rawWords = input.words === undefined || input.words === null ? [] : input.words;
  if (!Array.isArray(rawWords)) throw fail(`${name}: words must be a list`);
  const words = [...new Set(rawWords.map((word) => (typeof word === 'string' ? word.trim().toLowerCase() : '')))].filter(Boolean);
  for (const word of words) {
    if (word.length > CUSTOM_LIMITS.word || !WORD.test(word)) throw fail(`${name}: "${word}" is not a skill word (lowercase letters, digits and -)`);
  }
  if (words.length > CUSTOM_LIMITS.words) throw fail(`${name}: at most ${CUSTOM_LIMITS.words} words`);
  if (!words.length && slug(name)) words.push(slug(name));
  const own = optionalText(input.own, CUSTOM_LIMITS.skill, `${name}: own`);
  if (own && !SKILL.test(own)) throw fail(`${name}: "${own}" is not a skill name`);
  const preset = optionalText(input.preset, CUSTOM_LIMITS.preset, `${name}: preset`);
  const context = optionalText(input.context, CUSTOM_LIMITS.context, `${name}: context`);
  const icon = optionalText(input.icon, CUSTOM_LIMITS.icon, `${name}: icon`);
  if (input.check !== undefined && typeof input.check !== 'boolean') throw fail(`${name}: check must be true or false`);
  if (input.tier !== undefined && input.tier !== null && input.tier !== 'strong' && input.tier !== 'normal') throw fail(`${name}: tier must be strong or normal`);
  const rawMcp = input.mcp === undefined || input.mcp === null ? [] : input.mcp;
  if (!Array.isArray(rawMcp)) throw fail(`${name}: mcp must be a list of MCP server names`);
  const mcp = [...new Set(rawMcp.map((server) => (typeof server === 'string' ? server.trim() : '')))].filter(Boolean);
  for (const server of mcp) {
    if (server.length > CUSTOM_LIMITS.mcpName || !MCP_NAME.test(server)) throw fail(`${name}: "${server}" is not an MCP server name (letters, digits, _ and -)`);
  }
  if (mcp.length > CUSTOM_LIMITS.mcp) throw fail(`${name}: at most ${CUSTOM_LIMITS.mcp} MCP servers`);
  return {
    name,
    step: step as OpenSpecStep,
    words,
    own,
    preset,
    task,
    context,
    check: input.check === true,
    icon,
    tier: input.tier === 'strong' ? 'strong' : 'normal',
    ...(mcp.length ? { mcp } : {}),
  };
}

/** A list of custom stages, cleaned; throws on the first invalid one or a repeated name. */
export function parseCustomStages(raw: unknown): CustomStage[] {
  if (!Array.isArray(raw)) throw fail('Custom stages must be a list');
  if (raw.length > CUSTOM_LIMITS.stages) throw fail(`At most ${CUSTOM_LIMITS.stages} custom stages`);
  const out: CustomStage[] = [];
  const seen = new Set<string>();
  raw.forEach((item, index) => {
    let stage: CustomStage;
    try {
      stage = validateCustomStage(item);
    } catch (error) {
      throw fail(`Stage ${index + 1}: ${(error as Error).message}`);
    }
    const key = stage.name.toLowerCase();
    if (seen.has(key)) throw fail(`Two stages are named "${stage.name}"`);
    seen.add(key);
    out.push(stage);
  });
  return out;
}

/** The valid stages of a saved list, dropping the rest (a hand-edited file must not break the panel). */
export function sanitizeCustomStages(raw: unknown): CustomStage[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomStage[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, CUSTOM_LIMITS.stages)) {
    try {
      const stage = validateCustomStage(item);
      if (seen.has(stage.name.toLowerCase())) continue;
      seen.add(stage.name.toLowerCase());
      out.push(stage);
    } catch {
      // dropped
    }
  }
  return out;
}

/** The stage the engine runs for a custom stage. Apply-step and check stages are told the branch, like the built-ins. */
export function toStageDef(stage: CustomStage, origin: 'global' | 'scope'): StageDef {
  return {
    name: stage.name,
    step: stage.step,
    kind: stage.check ? 'run' : 'extra',
    words: stage.words.length ? stage.words : [slug(stage.name)],
    ...(stage.own ? { own: stage.own } : {}),
    ...(stage.preset ? { preset: stage.preset } : {}),
    tier: stage.tier ?? 'normal',
    branch: stage.check || stage.step !== 'Archive',
    check: !!stage.check,
    ...(stage.icon ? { icon: stage.icon } : {}),
    custom: origin,
    task: stage.task,
    context: stage.context ?? '',
    ...(stage.mcp?.length ? { mcp: [...stage.mcp] } : {}),
  };
}

/**
 * Every stage of a folder, in button order: the built-ins, the feature's own
 * extras (the Summary), then the library's custom stages and the folder's
 * (a folder stage replaces a library stage of the same name).
 */
export function mergeStages(library: CustomStage[], scope: CustomStage[], extras: StageDef[] = []): StageDef[] {
  const local = new Set(scope.map((stage) => stage.name.toLowerCase()));
  return [
    ...STAGES,
    ...extras,
    ...library.filter((stage) => !local.has(stage.name.toLowerCase())).map((stage) => toStageDef(stage, 'global')),
    ...scope.map((stage) => toStageDef(stage, 'scope')),
  ];
}

/** Custom stages as a file to share. */
export const exportStages = (stages: CustomStage[]): CustomStageExport => ({ howlness: 'openspec-stages', version: 1, stages });

/**
 * The stages in an imported file: an export (`{ howlness, version, stages }`),
 * a bare list or one stage, as JSON text or already parsed. Throws when it is
 * not valid.
 */
export function importStages(input: unknown): CustomStage[] {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      throw fail('The file is not valid JSON');
    }
  }
  if (data && typeof data === 'object' && !Array.isArray(data) && 'stages' in data) data = (data as { stages: unknown }).stages;
  else if (data && typeof data === 'object' && !Array.isArray(data)) data = [data];
  const stages = parseCustomStages(data);
  if (!stages.length) throw fail('The file has no stages');
  return stages;
}

/** `existing` with the imported stages added; one of the same name (any case) is replaced in place. */
export function mergeImported(existing: CustomStage[], imported: CustomStage[]): CustomStage[] {
  const out = [...existing];
  for (const stage of imported) {
    const at = out.findIndex((item) => item.name.toLowerCase() === stage.name.toLowerCase());
    if (at >= 0) out[at] = stage;
    else out.push(stage);
  }
  if (out.length > CUSTOM_LIMITS.stages) throw fail(`At most ${CUSTOM_LIMITS.stages} custom stages`);
  return out;
}

// ---------- examples ----------

const SONARQUBE_TASK = 'Run a SonarQube analysis of the code written for {change} and report what it finds. The code is in {target repos}. Read it, but do not change any tracked file.\n'
  + 'Everything runs on this machine against a LOCAL SonarQube Community server that this stage owns (http://localhost:9099), with its default rules: the "Sonar way" quality profile of each language and the default "Sonar way" quality gate. '
  + 'Do not change the local profiles or gate. Never use a shared or remote SonarQube or SonarCloud server, or the logged-in account of the `sonar` CLI or of an MCP server. '
  + 'Ignore any host, organization, token or profile in a repo\'s tracked sonar-project.properties, pom.xml or build file. Always unset SONAR_HOST_URL, SONAR_TOKEN and SONARQUBE_* for your commands (they may point at a remote server) and pass -Dsonar.host.url=http://localhost:9099 yourself.\n'
  + 'Server: use only the docker container `sonarqube-howlness`, never another SonarQube container on this machine (you do not know its admin password). If it does not exist, create it: '
  + '`docker run -d --name sonarqube-howlness -p 127.0.0.1:9099:9000 -v howlness-sonarqube-data:/opt/sonarqube/data sonarqube:community` (a fresh server has login admin:admin and the default rules). '
  + 'If it is stopped, start it. Wait until http://localhost:9099/api/system/status answers UP (the first start takes a few minutes). '
  + 'Get your own token without asking me: with curl and the login admin:admin, call POST /api/user_tokens/generate with name `howlness-{change}-<timestamp>` and type USER_TOKEN. '
  + 'Only if that login is refused, ask me for a token of this server. Keep the token out of every file and every command output: pass it as a command argument and never echo it.\n'
  + 'Analyse each repo\'s new code only: its branch against the default branch (set sonar.newCode.referenceBranch, or use the project\'s new code period; committed or not).\n'
  + 'Java and Kotlin repos: build with the repo\'s own tool and pass the scan as arguments, with JaCoCo coverage when the build has it. '
  + 'Maven: `mvn verify sonar:sonar -Dsonar.host.url=... -Dsonar.token=... -Dsonar.projectKey=...`. Gradle: `gradlew test sonar -Dsonar.host.url=...` with the same properties. '
  + 'TypeScript and JavaScript repos: run the tests with lcov coverage, then `sonar-scanner -Dsonar.javascript.lcov.reportPaths=coverage/lcov.info -Dsonar.sources=src` plus the same host, token and project key. '
  + 'Other languages: use sonar-scanner with the repo\'s own source and test folders.\n'
  + 'NON-INTRUSIVE: pass every property as a command argument, or put them in a file in {env folder}. Do not add sonar-project.properties, do not edit build files or any other tracked file, '
  + 'and do not commit, push, stash, reset, pull or switch branch. Build and coverage output the repo already ignores is fine. Before you finish, run `git status` in every repo and show it: it must show no change from this analysis.\n'
  + 'Do not fix anything. Finish with, per repo: the Quality Gate status, the new issues by severity (file, line, rule and message of each blocker and critical one), '
  + 'coverage and duplication on new code, and what you could not run and why. Then say whether Code review and Code quality can go ahead (they do not wait for this).';

const LOCAL_ENV_TASK = 'Set up a local environment where I, or another agent, can safely test the features of {change}. The code is in {target repos}: run the services from there.\n'
  + 'First work out what the feature needs: read the proposal, design and delta specs of {change}, and each repo\'s README, build files, docker-compose, Helm or Kubernetes config and CI definition. '
  + 'Note the services involved, what each depends on and how it starts.\n'
  + 'Then run every service the change touches or needs on this machine. A local service may point to another local one, or to shared test or development resources (APIs, databases, queues, auth) when running them locally is not worth it. '
  + 'Never point anything at production, and never write to, migrate or delete data in a shared resource: use read access or your own test data, and ask me before anything else. '
  + 'Take configuration from the repos\' own local or dev profiles, env files and docs. Ask me for any secret or login you need.\n'
  + 'SECRETS: a secret never goes into a file that git tracks or could track, not even application.properties, application.yml, .env, docker-compose or a Helm values file, and never into command output. '
  + 'Pass them as environment variables or JVM/CLI arguments from a start script, or put them in git-ignored override files (for example application-local.properties or .env.local) '
  + 'that you add to the repo\'s local-only ignore file (`git rev-parse --git-path info/exclude`: not shared, changes no tracked file). Keep the start scripts and the secrets file in {env folder}, outside every repo. '
  + 'Do not edit a tracked file to make the services run: if one truly must change, tell me first and say how to undo it. Before you finish, run `git status` in every repo and show it: it must show no change from this setup.\n'
  + 'Start the services so they keep running after this session ends (background processes that log to files, or containers), on fixed ports you check are free first. '
  + 'Check that each is healthy (health endpoint, a request, or the page loading), then smoke-test the main flow of the feature from the specs.\n'
  + 'Do not change the code, and do not commit, push, stash, reset, pull, switch branch or open a pull request: other sessions may be changing these folders at the same time, '
  + 'so only read files and run the build the repo already has. Config or helper files you need stay out of git.\n'
  + 'Save one runbook per repo of the change, as {env folder}/runbooks/<repo>.md (create the runbooks folder; <repo> is the repo\'s name with every character other than letters, digits, ".", "_" and "-" replaced by "-"), and finish by showing them. '
  + 'Each repo\'s runbook has three parts. 1) A table of that repo\'s services: name, port and URL, how it was started, log file, process id. '
  + '2) Connections: what each service talks to (another local service with its port, or a shared resource with its URL) and which setting carries that link. '
  + '3) Secrets: for each one, only its name, where the value came from and where it is stored now (file or environment variable), never its value. '
  + 'Also add the test logins and data, anything you could not set up and why, and the commands to start, stop, restart and reset everything.\n'
  + 'The start command must be one script in {env folder} (start.ps1 on Windows, start.sh elsewhere) that reads the secrets file there, skips what already runs, '
  + 'brings everything up in the right order, and touches the repos only to run their normal build.\n'
  + 'Also save env.json in {env folder}, so tools can read the set-up. Plain JSON, no comments: {"start":{"command":"<one command that runs the start script>"},'
  + '"services":[{"name":"<unique name>","repo":"<repo>","port":<number>,"url":"http://localhost:<port>/","health":"http://localhost:<port>/<health path>",'
  + '"start":{"command":"<command that starts only this service>","cwd":"<absolute folder: one of the repo folders above, or {env folder}>"},"stop":{"command":"<command that stops only this service>"}}],'
  + '"links":[{"from":"<service that calls>","to":"<service it calls>","setting":"<short description>","file":"<absolute path of a git-ignored settings file, or a file in {env folder}>",'
  + '"key":"<setting name>","value":"<value that points it at the local service>","unlinkValue":"<the shared test or development value it uses otherwise>"}]}. '
  + 'Add a link for each connection a setting carries, so the user can switch it in the Local env panel; the app only ever writes a link\'s file when git ignores it. '
  + 'Use absolute paths and localhost URLs, check that env.json is valid JSON and that the ports you wrote are the real ones.';

/** MAI Workstation's SonarQube and Local env stages, generalised: import them from the settings. */
export const EXAMPLE_STAGES: CustomStage[] = [
  {
    name: 'SonarQube',
    step: 'Apply',
    words: ['sonarqube'],
    own: null,
    preset: null,
    task: SONARQUBE_TASK,
    context: 'The code is in {target repos}. Analyse the new code only, against the local SonarQube with its default rules (never a remote one), and change no tracked file. Earlier settings files are in {env folder}.',
    check: true,
    icon: '📡',
    tier: 'normal',
  },
  {
    name: 'Local env',
    step: 'Apply',
    words: ['local-env'],
    own: null,
    preset: null,
    task: LOCAL_ENV_TASK,
    context: 'The code is in {target repos}. Its per-repo runbooks ({env folder}/runbooks/<repo>.md), start script, secrets file and env.json are in {env folder}: to bring the services back up (after a restart of the PC, say), '
      + 'run the start script there, check the health of each service and update the repo\'s runbook and env.json (an older shared RUNBOOK.md there is only a fallback). Do not change, commit, push, stash, reset or switch branch in the repos, '
      + 'and keep every secret out of files git tracks.',
    check: false,
    icon: '🧪',
    tier: 'normal',
  },
  FEATURE_ENV_EXAMPLE,
];
