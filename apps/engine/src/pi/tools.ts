import { APPROACH_PATTERN_IDS, BUILTIN_CHECKS, describeNextActions, nextActionJsonSchema, MAX_NEXT_STEPS, NEXT_STEP_GROUP_MAX, NEXT_STEP_HINT_MAX, type GoalStatus, type NextStepCandidate, type NextStepItem, type SubagentOutcome, type SessionPlan, type TodoStatus, type BackgroundCommand } from '@howlness/protocol';
import { normalizeNextSteps, pinNextSteps } from '../next-steps.js';
import { MASTER_STEP_RULE } from '../config.js';
import { ARTIFACT_TOOLS, runArtifactTool, type ArtifactToolHost } from '../artifact-tools.js';
import { WEB_TOOLS } from '../web.js';
import { commandState, outputTail } from '../background.js';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import {
  MAX_SESSION_LINKS,
  MAX_TURN_ARCHIVES,
  MAX_TURN_CONFIGURES,
  MAX_TURN_RENAMES,
  MAX_TURN_WAITS,
  SESSION_NAME_MAX,
  WAIT_DEFAULT_SECONDS,
  WAIT_MAX_SECONDS,
  WAIT_REASON_REQUIRED,
  WAIT_REASON_SECONDS,
  oneLine,
  sessionIdOf,
  type CoordinationAction,
} from '../coordination.js';

export interface ArchiveOutcome {
  archived: string[];
  refused: Array<{ id: string; reason: string }>;
}

/** What the model proposes (typed `action`, or the older `prompt` + `kind`); `normalizeNextSteps` checks it. */
export type NextStep = NextStepItem;

export interface SubagentRequest {
  task: string;
  name?: string;
  preset?: string;
  readOnly?: boolean;
  /** Model reference for the sub-agent (as list_sessions prints it); default: Fusion on Copilot when offered, else the parent's model when it belongs to the active backend. */
  model?: string;
  /** Reasoning effort; default: the parent's. */
  effort?: string;
  /** Return at once; the result arrives as this session's next message. */
  background?: boolean;
  /** A participant of a native orchestration run: the run card shows it, so no sub-agent card/event is added. */
  quiet?: boolean;
  /** Run the child in this working folder instead of the parent's (worktree-backed orchestration attempts/lanes). */
  cwd?: string;
  /** The isolated worktree and branch to record on the child session. */
  worktree?: string;
  branch?: string;
  /**
   * false: keep the child in the Sub-agents tab and its events, but add no sub-agent card to the parent's timeline (a
   * checks run shows its checks on its own card).
   */
  card?: false;
  /** The child's skills and on-request MCP servers, instead of its persona's. */
  skills?: string[];
  mcp?: string[];
  /** Called with the child's session id as soon as it exists, before it finishes. */
  onStart?: (childId: string) => void;
  /** Filled in by the host: what became of the attachments the task points at (`⟦att:N⟧`), for the tool result. */
  notes?: string[];
}

export interface SubagentResult {
  childId: string;
  ok: boolean;
  text: string;
  /** Not started because the session already runs as many sub-agents as it may: wait for one to finish. */
  busy?: boolean;
  /** What the sub-agent reported with report_outcome; absent when it ended without. */
  outcome?: SubagentOutcome | null;
  reason?: string;
  /** What the child session cost, when it ended (for the run card's spend). */
  costUsd?: number;
  tokensIn?: number;
  tokensOut?: number;
  /** The child's turn was stopped (interrupted) rather than finishing or failing on its own. */
  stopped?: boolean;
}

/** How text sent to another session reached it: steered into the running turn, queued for its next turn, or it was not
 *  working and the message started its turn. */
export type MessageDelivery = 'steer' | 'queued' | 'started';

/**
 * What a session can do to the other sessions of its scope. The methods throw
 * an Error whose message says why an action was refused; the tools turn it
 * into the tool result.
 */
export interface SessionBridge {
  /**
   * A Workspace Master: it starts one session per turn and hears when the
   * sessions it started or messaged end a turn (see coordination.ts).
   */
  coordinator?: boolean;
  startSession(input: {
    prompt: string;
    title?: string;
    /** The one emoji the new session is shown with; a value that is not an emoji is ignored (the kind's default stays). */
    emoji?: string;
    worktree?: boolean;
    /** Preset id for the new session: developer, explorer, code-reviewer… */
    preset?: string;
    /** Skill names the new session should load. */
    skills?: string[];
    /** Model reference, reasoning effort and session mode (validated against `sessionCatalog`). */
    model?: string;
    effort?: string;
    mode?: string;
    /** Only the active backend can start a session; a different one is refused. */
    backend?: string;
    /** Hear when its first turn ends (Workspace Masters always do). */
    notifyMe?: boolean;
    /** Multi-repo workspaces only: the repo (label or id) of the workspace to start it in; default this session's own. */
    repo?: string;
    /** Filled in by the host: what became of the attachments the prompt points at (`⟦att:N⟧`), for the tool result. */
    notes?: string[];
  }): Promise<string>;
  /**
   * `notifyMe`: the target's next turn end arrives as this session's next message.
   * `immediate` is accepted for older callers; all messages now take the earliest safe delivery path.
   * `notes` is filled in by the host with what became of the attachments the text points at (`⟦att:N⟧`).
   * Returns what happened to the text: steered mid-turn, queued for its next turn, or started its turn.
   */
  messageSession(input: { sessionId: string; text: string; notifyMe?: boolean; immediate?: boolean; notes?: string[] }): Promise<MessageDelivery | void>;
  /** Ends the turn `sessionId` is running, as the user's Stop button does; resolves with what was stopped. */
  stopSession?(input: { sessionId: string }): Promise<{ id: string; title: string }>;
  /**
   * Set only for a Change Master: the id of the workspace's Workspace Master (created on
   * the first need), where it hands work that is outside its change.
   */
  workspaceMasterId?(): Promise<string>;
  /** What another session (any scope) holds: a summary, its transcript, plan, artifacts or its scope's notes. */
  readSession?(input: { sessionId: string; part: SessionPart; limit?: number; before?: number; item?: string }): Promise<string> | string;
  /** The text of one artifact of another session (or the list, without an id). */
  readSessionArtifact?(input: { sessionId: string; artifactId?: string; offset?: number; maxChars?: number }): Promise<string> | string;
  /** Blocks until the condition holds, the timeout passes or the turn is stopped; the text says which. */
  waitForSession?(input: { sessionId: string; until: WaitCondition; text?: string; timeoutSeconds: number; reason?: string }, signal?: AbortSignal): Promise<string>;
  /** Subscribes to the next turn end of a session: its report arrives as this session's next message. */
  watchSession?(input: { sessionId: string }): Promise<string> | string;
  /** Leads only: stops hearing a watched session's failures. */
  unwatchSession?(input: { sessionId: string }): Promise<string> | string;
  /** Leads only: retries a failed session they launched or watch (the Retry button), within a per-session cap. */
  retrySession?(input: { sessionId: string }): Promise<string>;
  /** Leads only: continues an interrupted session they launched or watch, within the same cap. */
  resumeSession?(input: { sessionId: string }): Promise<string>;
  /** Changes model, effort, mode, approvals or skills of another session; the text is the tool result. */
  configureSession?(input: {
    sessionId: string;
    model?: string;
    effort?: string;
    mode?: string;
    approvals?: string;
    skills?: string[];
  }): Promise<string>;
  /** Renames this session when `sessionId` is left out, or another session of the scope. */
  renameSession(input: { sessionId?: string; title: string }): Promise<void> | void;
  /** Archives what it may; the rest comes back with the reason. */
  archiveSessions(input: { sessionIds: string[] }): Promise<ArchiveOutcome> | ArchiveOutcome | void;
  /** The legacy tool's limits: claims room for an action, or returns the refusal text (coordination.ts). */
  claim?(action: CoordinationAction, count?: number): string | null;
  /** The claimed action did not happen: give its room back. */
  release?(action: CoordinationAction, count?: number): void;
  sessionRoster(input?: { allScopes?: boolean }): Array<{ id: string; title: string; state: string; branch?: string | null; scope?: string; model?: string | null; preset?: string; limits?: string[] }>;
  /** The presets and skills a new session can be started with, and the active backend's models, efforts and modes it can use. */
  sessionCatalog(): SessionCatalog;
}

export interface SessionCatalog {
  /** `limits`: what the agent cannot do (change files, run commands), so a lead does not hand it work it would refuse. */
  presets: Array<{ id: string; name: string; description: string; limits?: string[] }>;
  skills: Array<{ name: string; description: string }>;
  models?: string[];
  efforts?: string[];
  modes?: string[];
  backends?: string[];
  approvals?: string[];
}

export type SessionPart = 'summary' | 'transcript' | 'item' | 'plan' | 'artifacts' | 'notes' | 'diagnostics';
export const SESSION_PARTS: SessionPart[] = ['summary', 'transcript', 'item', 'plan', 'artifacts', 'notes', 'diagnostics'];
export type WaitCondition = 'idle' | 'turn_end' | 'text';
export const WAIT_CONDITIONS: WaitCondition[] = ['idle', 'turn_end', 'text'];
/** Transcript items read_session returns by default, and at most. */
export const READ_ITEMS_DEFAULT = 30;
export const READ_ITEMS_MAX = 200;
/** Characters read_session_artifacts returns by default, and at most. */
export const READ_ARTIFACT_DEFAULT = 20_000;
export const READ_ARTIFACT_MAX = 100_000;

/** The goal and todo list the user watches while the session works. */
export interface PlanBridge {
  setGoal(input: { objective: string; doneWhen?: string; status?: GoalStatus; note?: string; title?: string }): { plan: SessionPlan; text: string };
  writeTodos(todos: Array<{ content: string; status?: TodoStatus }>, notes?: string): { plan: SessionPlan; text: string };
  /** Marks one step by position or content; it throws with the list named when there is no such step. */
  tickTodo(input: { step?: unknown; content?: unknown; status?: unknown; advance?: unknown; notes?: string }): { plan: SessionPlan; text: string };
}

const TODOS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      content: { type: 'string', description: 'One step as a short title: an imperative of 3-6 words, under 40 characters, e.g. "Add retry to client". No explanations.' },
      status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
    },
    required: ['content'],
  },
};

/** Written along with a plan call the agent makes anyway, so keeping them costs no extra turn. */
const NOTES_SCHEMA = {
  type: 'string',
  description: 'Optional: your working notes, at most 2000 characters; replaces the earlier ones. A long session can continue on a fresh context, and these come with it: '
    + 'write what you would need then and cannot see in the code (decisions and why, findings, what failed, exact ids or commands). Pass them when something like that comes up, not on every call.',
};
const notesInput = (raw: unknown): string | undefined => (typeof raw === 'string' ? raw : undefined);

/** The steps a model sent to set_goal or todo_write, as the plan bridge takes them. */
function todoInput(raw: unknown): Array<{ content: string; status: TodoStatus }> {
  return Array.isArray(raw)
    ? raw.map((entry: { content?: unknown; status?: unknown } | null) => ({
      content: String(entry?.content ?? ''),
      status: entry?.status === 'in_progress' || entry?.status === 'completed' ? entry.status : 'pending',
    }))
    : [];
}

/** The Artifacts tab of this session's repo/folder: what agents chose to keep in front of the user. */
export type ArtifactBridge = ArtifactToolHost;

/** The skills, MCP servers, agents and CLI tools the user switches in Customize: readable, and asked for through a card. Never writable. */
export interface CapabilityBridge {
  /** The detail of one kind (cli, skills, mcp, agents) or of all. */
  list(kind?: string): string | Promise<string>;
  /** Shows the user a card for a change and returns what to tell the agent; the user's click applies it. */
  request(input: unknown): string | Promise<string>;
  /** False when the session has no request_capability tool (headless or autopilot): it asks in its reply instead. */
  canRequest?: boolean;
}

/** My Notes: the user's private document for this scope. Read-only to agents. */
export interface NotesBridge {
  read(): Promise<string>;
}

/**
 * OpenSpec in this session's folder (features/openspec): a read-only digest of
 * its changes, and starting a stage of a change as its own tagged session. Set
 * only when the scope is an OpenSpec root, through a tool-host contributor.
 */
export interface OpenSpecBridge {
  /** The change this session is tagged with (the default for both tools), or null. */
  change: string | null;
  /** Stage names `runStage` accepts, for the tool's description. */
  stages: string[];
  /** One change in detail, or every active change in a line each. */
  status(input: { change?: string }): Promise<string>;
  /** Starts the stage, or says why not; the text is the tool result either way. */
  runStage(input: { change?: string; stage: string; notes?: string; name?: string; checks?: string[] }): Promise<string>;
  /** Reads, or replaces, the code repos a change works in (`openspec_repos`); the text is the tool result. */
  repos?(input: { change?: string; action?: 'list' | 'set' | 'add' | 'remove'; repos?: string[] }): Promise<string>;
  /** Tracks, or stops tracking, another pull request the change depends on (`openspec_related_pr_add/remove`); the text is the tool result. */
  relatedPrAdd?(input: { change?: string; pr: string }): Promise<string>;
  relatedPrRemove?(input: { change?: string; pr: string }): Promise<string>;
  /** Creates a new change (and its Change Master); the text is the tool result, a refusal included. */
  newChange?(input: { description: string; jiraKey?: string; id?: string }): Promise<string>;
  /**
   * Set only for the Workspace Master: the id of a change's Change Master (created
   * on the first need). Throws with the reason when the change does not exist or is archived.
   */
  changeMasterId?(change: string): Promise<string>;
  /** Records the settled decision of a question (or a decision of its own) in the change's log. */
  recordDecision?(input: { change?: string; question?: string; decision: string; reason?: string }): Promise<string>;
  /** Records a fix made after the first implementation, for the change's retro (args as the tool got them). */
  recordCorrection?(input: { change?: string; args: Record<string, unknown> }): Promise<string>;
  /** For a session tagged with a change: the ranked steps its state calls for (`next-candidates.ts`), pinned by `suggest_next_steps`. */
  nextSteps?(): Promise<NextStepCandidate[]>;
}

/** How long `suggest_next_steps` waits for the change's own steps before it shows the model's alone. */
const NEXT_STEPS_PIN_TIMEOUT_MS = 5000;

/** Added to the `suggest_next_steps` result while the turn still owes its reply, so the model does not take the call as the answer. */
const REPLY_STILL_OWED = ' This call is not your reply, and text written before it does not count as one: write your complete final reply to the user now. NO_REPLY is not an answer.';

/** Added instead when the answer was already written before the call: the user has it, so it must not be written again. */
const REPLY_STANDS = ' Your reply above stands and the user has it; do not write it again. End the turn: answer exactly NO_REPLY.';

const replyNote = (outcome: { replyOwed: boolean; replyStands?: boolean } | void): string =>
  outcome?.replyStands ? REPLY_STANDS : outcome?.replyOwed ? REPLY_STILL_OWED : '';

const withinMs = <T>(promise: Promise<T>, ms: number): Promise<T> => new Promise<T>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('timed out')), ms);
  timer.unref?.();
  promise.then(resolve, reject).finally(() => clearTimeout(timer));
});

/**
 * A memory of compact notes kept for the sessions of one repo or folder, shown
 * to each of them when it opens. Every method returns the tool result text, a
 * refusal included.
 */
export interface MemoryBridge {
  max: number;
  maxText: number;
  priorities: string[];
  list(): string;
  save(input: { text: string; priority?: string }): string;
  update(input: { id: string; text?: string; priority?: string }): string;
  remove(input: { id: string }): string;
}

/**
 * What the agents know about the person, across every folder: notes and a glossary (`user-memory.ts`). Every
 * method returns the tool result text, a refusal included. There is no delete: only the user removes entries.
 */
export interface UserMemoryBridge {
  kinds: string[];
  maxNotes: number;
  maxNoteText: number;
  maxGlossary: number;
  maxMeaningText: number;
  list(): string;
  save(input: { text: string; kind?: string }): string;
  update(input: { id: string; text?: string; kind?: string }): string;
  glossaryList(): string;
  glossarySet(input: { term: string; meaning: string; aliases?: string[] }): string;
}

/** Optional services a feature adds to a session's tools (see `SessionHost.addToolHostContributor`). */
export interface ToolHostExtensions {
  openspec?: OpenSpecBridge;
  memory?: MemoryBridge;
  userMemory?: UserMemoryBridge;
}

/** What the user sent back from a question card: an answer, plus files attached to it. */
export interface AskUserReply {
  /** Ready to hand back as the tool result text (the answer and any attached file contents). */
  text: string;
  /** Images travel as content blocks, the same way the prompt composer sends them. */
  images: Array<{ data: string; mimeType: string }>;
  /** With `rawAnswer`: each question's own answer, in the order asked ('' for one left blank). */
  answers?: string[];
}

/** One question of an ask_user call; a call asks one question or a batch of up to four. */
export interface AskUserQuestion {
  question: string;
  context?: string;
  choices: string[];
  allowFreeform: boolean;
  /** The user may pick several choices (checkboxes); the answer lists them all. */
  multiple?: boolean;
  /** Which choice the asker recommends (see `Question.recommended`); absent means the first. */
  recommended?: number | null;
}

/** What ask_user asks: a batch answered one by one, and who answers it. */
export interface AskUserRequest {
  questions: AskUserQuestion[];
  ask?: 'user' | 'parent';
}

/** One secret the session asks the user for: the name it is stored under and what it is for. */
export interface SecretAskInput {
  name: string;
  description: string;
}

/** What ask_user_secret asks: secrets the user types into a card and the engine stores for the workspace. */
export interface AskSecretRequest {
  entries: SecretAskInput[];
}

/** The tool result of ask_user_secret: only the names, never a value. */
export interface AskSecretReply {
  text: string;
}

/** A session's own background commands. */
export interface BackgroundBridge {
  list(): BackgroundCommand[];
  /** Starts it and watches it for a moment, so a command that fails at once says so in the same call. */
  start(input: { command: string; name: string }, signal?: AbortSignal): Promise<{ command: BackgroundCommand; output: string }>;
  read(id: string): { command: BackgroundCommand; output: string } | null;
  /** Null when no such command is running. */
  stop(id: string): Promise<BackgroundCommand | null>;
}

export interface ToolHost extends ToolHostExtensions {
  askUser(input: AskUserRequest, signal?: AbortSignal): Promise<AskUserReply>;
  /**
   * Ask the user for secrets stored in the workspace. The user types them in a card; the
   * engine saves them in the workspace's secrets and the tool result names them, never values.
   */
  askSecret(input: AskSecretRequest, signal?: AbortSignal): Promise<AskSecretReply>;
  /**
   * The session that started this one (a sub-agent's parent, or the session that launched
   * it), when one may ask it instead of the user (ask_user with ask="parent").
   */
  askParent?: { id: string; title: string } | null;
  /** Answers a question a session this one started asked it; the text is this tool's result. */
  answerQuestion?(input: { sessionId: string; answer: string }): Promise<string> | string;
  /** `replyOwed`: the turn still has to write its final reply to the user (not a retry turn that already sent it). */
  suggestNextSteps(steps: NextStep[]): { replyOwed: boolean; replyStands?: boolean } | void;
  /** Only a sub-agent has it: records how its task went, for the card its spawner shows. */
  reportOutcome?(input: { status: SubagentOutcome; reason: string }): void;
  /** Whether a session of this scope exists (checks `open_session` / `send_message` proposals). */
  sessionExists?(id: string): boolean;
  /** Whether this session's folder uses OpenSpec, and the change it works on (for `openspec_*` proposals). */
  openspecContext?(): { enabled: boolean; change: string | null };
  linkSessions(sessionIds: string[], note?: string): void;
  spawnSubagent(request: SubagentRequest, signal?: AbortSignal): Promise<SubagentResult>;
  /** Run a native orchestration pattern (`run_approach`): builder-verifier, parallel-lanes, best-of-n, council-of-models or specialist-reviewers. */
  runApproach?(input: unknown, signal?: AbortSignal): Promise<string>;
  /** Start checks as read-only sub-agents and return a run id (`run_checks`, ADR-0090). */
  runChecks?(input: unknown, signal?: AbortSignal): Promise<string>;
  /** Read a checks run's state, and its complete report once it has settled. */
  checkRunStatus?(runId: string): string;
  /** Only a cost review session has it: the cost figures of its workspace or the whole app (docs/COST-METRICS.md). */
  readCosts?(input: { view: 'summary' | 'session' | 'internals'; sessionId?: string; from?: string; to?: string; limit?: number }): string;
  /** Commands that go on running while the agent works (background.ts). */
  background?: BackgroundBridge;
  /** Other sessions of this scope: every session may coordinate them. */
  sessions?: SessionBridge;
  /** The visible plan of this session (always present in production). */
  plan?: PlanBridge;
  /** The session's Artifacts tab (always present in production). */
  artifacts?: ArtifactBridge;
  /** The user's My Notes for this scope (always present in production). */
  notes?: NotesBridge;
  /** What can be switched on in Customize, and the request for it (always present in production). */
  capabilities?: CapabilityBridge;
  /** Sets the emoji the session is shown with; throws when the value is not one. */
  setEmoji?(emoji: string): void;
  /** Keeps a skill's instructions word for word across compactions and fresh contexts of this session (or stops doing so); returns what to tell the agent, throws for an unknown or switched-off skill. */
  pinSkill?(name: string, persistent: boolean): string;
}

const schema = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });

/** How many questions one ask_user call may put to the user at once. */
const MAX_ASK_QUESTIONS = 4;
/** How many secrets one ask_user_secret call may ask for at once. */
const MAX_ASK_SECRETS = 5;

/**
 * The question's context with its technical details folded under it, as the collapsed block the question card draws.
 * The fence is longer than any run of tildes inside, so the details can hold code blocks of their own.
 */
function askContext(context: unknown, details: unknown): string | undefined {
  const plain = typeof context === 'string' ? context.trim() : '';
  const technical = typeof details === 'string' ? details.trim() : '';
  if (!technical) return plain || undefined;
  const longest = Math.max(2, ...(technical.match(/~+/g) ?? []).map((run) => run.length));
  const fence = '~'.repeat(longest + 1);
  const block = `${fence}howl-details\ntitle: Technical details\n---\n${technical}\n${fence}`;
  return plain ? `${plain}\n\n${block}` : block;
}

/** One question of a call, from the batch `questions` or from the lone `question` a single call asks. */
function askQuestion(raw: any): AskUserQuestion | null {
  const question = typeof raw?.question === 'string' ? raw.question.trim() : '';
  if (!question) return null;
  return {
    question,
    context: askContext(raw.context, raw.details),
    choices: Array.isArray(raw.choices) ? raw.choices.map(String) : [],
    allowFreeform: raw.allow_freeform !== false,
    ...(raw.multiple === true && Array.isArray(raw.choices) && raw.choices.length > 1 ? { multiple: true } : {}),
  };
}

/** The questions a call asks: `questions` (at most four), or its single `question`, in that order. */
function askedQuestions(params: any): AskUserQuestion[] {
  if (Array.isArray(params.questions)) {
    return params.questions
      .slice(0, MAX_ASK_QUESTIONS)
      .map((entry: any) => askQuestion(entry))
      .filter((entry: AskUserQuestion | null): entry is AskUserQuestion => entry !== null);
  }
  const single = askQuestion(params);
  return single ? [single] : [];
}

const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }], details: {} });

/** Our custom tools, built per session so each one closes over that session's services. */
function backgroundTools(background: BackgroundBridge): ToolDefinition<any>[] {
  const listed = () => background.list().map((item) => `- ${item.id} "${item.name}" ${commandState(item)}: ${item.command}`).join('\n')
    || 'No background commands in this session.';
  return [
    {
      name: 'start_command',
      label: 'Start a background command',
      description:
        'Run a shell command in the background and go on working: a dev server, a watcher, a long test run or build. It returns after a moment with the '
        + 'command\'s id and first output. When the command ends you get a message by yourself, also after your turn is over, so never poll or sleep for it: '
        + 'do other work, or end your turn and say what you are waiting for. The user sees it in the side panel and can stop it. '
        + 'It runs in the session folder with the same shell and approvals as bash, and has no time limit. It ends when howlness closes.',
      promptSnippet: 'start_command: run a dev server, long test run or build in the background while you go on; you are told when it ends.',
      promptGuidelines: [
        'Use start_command, not bash with & or nohup, for anything that keeps running or takes more than about a minute when you have other work to do.',
        'Stop a server you started with stop_command when the work that needed it is done, unless the user wants to keep it.',
      ],
      parameters: schema({
        command: { type: 'string', description: 'The shell command, as you would give it to bash.' },
        name: { type: 'string', description: 'Two or three words the user reads in the side panel: "Dev server", "Unit tests".' },
      }, ['command', 'name']),
      async execute(_callId: string, params: any, signal?: AbortSignal) {
        const command = String(params.command ?? '').trim();
        if (!command) return text('Not started: command is empty.');
        const name = String(params.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || command.slice(0, 60);
        try {
          const started = await background.start({ command, name }, signal);
          const output = outputTail(started.output, 40).trim() || '(nothing printed yet)';
          return text(started.command.state === 'running'
            ? `Started "${name}" in the background with id ${started.command.id}. You get a message when it ends.\nOutput so far:\n${output}`
            : `"${name}" (${started.command.id}) already ended: it ${commandState(started.command)}.\nOutput:\n${output}`);
        } catch (error) {
          return text(`Not started: ${error instanceof Error ? error.message : String(error)}`);
        }
      },
    },
    {
      name: 'read_command',
      label: 'Read a background command',
      description: 'Read how a background command stands and the end of what it printed. Without an id: the list of this session\'s background commands.',
      promptSnippet: 'read_command: the state and output of a background command, or the list of them.',
      parameters: schema({
        id: { type: 'string', description: 'The id start_command returned.' },
        lines: { type: 'number', description: 'How many of the last lines to return (default 100, at most 1000).' },
      }),
      async execute(_callId: string, params: any) {
        const id = String(params.id ?? '').trim();
        if (!id) return text(listed());
        const found = background.read(id);
        if (!found) return text(`There is no background command ${id} in this session.\n${listed()}`);
        const lines = Math.min(1000, Math.max(1, Math.round(Number(params.lines) || 100)));
        // Long lines count too: the result stays within what one tool call may put in the context.
        const output = outputTail(found.output, lines).slice(-50_000).trim() || '(nothing printed)';
        return text(`"${found.command.name}" ${commandState(found.command)}.\n${output}`);
      },
    },
    {
      name: 'stop_command',
      label: 'Stop a background command',
      description: 'Stop a background command of this session, with every process it started.',
      promptSnippet: 'stop_command: stop a background command.',
      parameters: schema({ id: { type: 'string', description: 'The id start_command returned.' } }, ['id']),
      async execute(_callId: string, params: any) {
        const stopped = await background.stop(String(params.id ?? '').trim());
        return text(stopped ? `Stopped "${stopped.name}".` : `Nothing to stop: that command is not running.\n${listed()}`);
      },
    },
  ];
}

export function createCustomTools(host: ToolHost): ToolDefinition<any>[] {
  const agentChoices = host.sessions?.sessionCatalog().presets ?? [];
  const agentList = agentChoices.map((agent) => `${agent.id} (${agent.name})`).join(', ');
  const catalogModels = host.sessions?.sessionCatalog().models ?? [];
  const hasFusion = catalogModels.includes('copilot/fusion');
  // Only a Workspace Master or Change Master hands work to new sessions; a regular session does it itself (see SOLO_GUIDANCE).
  const soloNote = host.sessions?.coordinator === true ? `\n${MASTER_STEP_RULE}`
    : '\nstart_session (and a step that starts a new session) is for Workspace Masters only: in this session you do the work yourself, so offer steps that run here (send_prompt, run_check, commit_and_push, …) and never "start a new/developer/worktree session".';
  const tools: ToolDefinition<any>[] = [
    {
      name: 'ask_user',
      label: 'Ask the user',
      // The turn must stop here: in parallel mode the other tool calls of the same message would keep working.
      executionMode: 'sequential',
      description:
        'Ask the user for a decision you cannot safely make alone (scope, ambiguity, a risky or irreversible step). '
        + 'Ask one focused question per call, or up to 4 questions in one batch when they belong together: the user answers '
        + 'a batch one by one and submits it, and all the answers arrive together as the tool result. Put the recommended '
        + 'choice first, and never write the question as a chat message instead of calling this tool. '
        + 'Write it for someone who has not followed your work and may not know the code: a plain question, short choices that '
        + 'each say what happens if picked, and the technical background only in details, which the card shows collapsed. '
        + 'Set multiple: true on a question whose choices can apply together (the user ticks any number and may add a note).'
        + (host.askParent
          ? ` This session was started by "${oneLine(host.askParent.title, 60)}" (${host.askParent.id}): pass ask: "parent" for a decision about how to carry out that work (which file, branch, preset or approach), and "user" (the default) for what only the user can decide (the product, a risk, their own preference). The user can answer either; when that session cannot answer now, the question goes to the user.`
          : ''),
      promptSnippet: host.askParent
        ? 'ask_user: ask the user a decision, or the session that started this one with ask: "parent" (the answer comes back as the tool result).'
        : 'ask_user: ask the user a decision (the answer comes back as the tool result).',
      promptGuidelines: [
        'Use ask_user instead of guessing when a decision belongs to the user, or before a risky/irreversible step.',
        'Ask up to 4 questions in one batch when they belong together; the user answers them one by one and submits the batch.',
        ...(host.askParent ? ['A decision about how to do the work you were given goes to the session that started it (ask: "parent"), not to the user.', 'With ask: "parent" ask exactly one question: a parent answers in one shot through answer_question, so a batch is folded to its first question.'] : []),
        'Never end your turn saying you are blocked: call ask_user.',
      ],
      parameters: schema({
        questions: {
          type: 'array',
          description: 'Up to 4 questions answered one by one in a wizard, when they belong together.',
          items: {
            type: 'object',
            properties: {
              question: { type: 'string', description: 'One plain sentence, answerable without knowing the code.' },
              context: { type: 'string', description: 'One or two plain sentences the user needs to decide; leave it out when the question is clear without it.' },
              details: { type: 'string', description: 'Optional technical background (files, functions, commits, causes), in markdown. Shown collapsed.' },
              choices: { type: 'array', items: { type: 'string' }, description: 'Optional choices, recommended first: short, in plain words, each saying what happens if picked.' },
              allow_freeform: { type: 'boolean', description: 'Whether the user may type an answer instead.' },
              multiple: { type: 'boolean', description: 'Set true when several choices can apply at once: the user ticks any number of them.' },
            },
            required: ['question'],
          },
        },
        question: { type: 'string', description: 'A single question, a batch of one; use questions to ask several together.' },
        context: { type: 'string', description: 'Context for a single question; each entry of questions takes its own.' },
        details: { type: 'string', description: 'Technical background for a single question, shown collapsed; each entry of questions takes its own.' },
        choices: { type: 'array', items: { type: 'string' }, description: 'Choices for a single question; each entry of questions takes its own.' },
        allow_freeform: { type: 'boolean', description: 'Whether the user may type an answer instead, for a single question.' },
        multiple: { type: 'boolean', description: 'For a single question: true when several choices can apply at once.' },
        ask: {
          type: 'string',
          enum: ['user', 'parent'],
          description: 'Who answers: the user (default), or "parent" — the session that started this one — for a decision about how to carry out that work.',
        },
      }),
      async execute(_callId: string, params: any, signal?: AbortSignal) {
        const ask = params.ask === 'parent' ? 'parent' as const : 'user' as const;
        const requested = askedQuestions(params);
        if (!requested.length) return text('Not asked: give a question, or 1–4 questions in one batch, then call ask_user again.');
        // A parent answers in one shot with answer_question: only one question can go to it.
        const folded = ask === 'parent' && requested.length > 1;
        const capped = Array.isArray(params.questions) && params.questions.length > MAX_ASK_QUESTIONS;
        const reply = await host.askUser({ questions: folded ? requested.slice(0, 1) : requested, ask }, signal);
        const notes = [
          folded ? `Only the first question was asked: ask: "parent" answers one question per call. Ask the others in a later call.` : '',
          capped ? `An ask_user call asks at most ${MAX_ASK_QUESTIONS} questions: the rest were not asked.` : '',
        ].filter(Boolean);
        return {
          content: [
            { type: 'text' as const, text: notes.length ? `${reply.text}\n\n${notes.join('\n')}` : reply.text },
            ...reply.images.map((image) => ({ type: 'image' as const, data: image.data, mimeType: image.mimeType })),
          ],
          details: {},
        };
      },
    },
    {
      name: 'ask_user_secret',
      label: 'Ask the user for a secret',
      // The turn must stop here, like ask_user: nothing else runs while the user types the secret.
      executionMode: 'sequential',
      description:
        'Ask the user to provide one or more secrets (a password, a token, a test login) without the value ever reaching you. '
        + 'The user types them in a card; the engine stores them in this workspace\'s secrets under the names you give and the tool '
        + 'result only confirms which names are saved. Use them in shell commands as $NAME (or $env:NAME), never ask the user to '
        + 'paste a secret into the chat. Ask for up to 5 at once, each with a short description saying what it is for.',
      promptSnippet: 'ask_user_secret: ask the user for secrets (stored in the workspace; you never see the values).',
      promptGuidelines: [
        'Use ask_user_secret when you need a secret (a login, a token, a password): the user types it, you only ever get the name.',
        'Never ask the user to paste a secret into the chat; call ask_user_secret instead.',
      ],
      parameters: schema({
        secrets: {
          type: 'array',
          description: 'The secrets you need: a name (capital letters, digits and "_") and what each is for.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'The secret name as an environment variable, e.g. E2E_TEST_PASSWORD.' },
              description: { type: 'string', description: 'What it is for and where it is used, one sentence.' },
            },
            required: ['name', 'description'],
          },
        },
      }, ['secrets']),
      async execute(_callId: string, params: any, signal?: AbortSignal) {
        const raw = Array.isArray(params.secrets) ? params.secrets : [];
        const entries = raw
          .slice(0, MAX_ASK_SECRETS)
          .map((item: any) => ({
            name: typeof item?.name === 'string' ? item.name.trim() : '',
            description: typeof item?.description === 'string' ? item.description.trim() : '',
          }))
          .filter((item: { name: string }) => item.name);
        if (!entries.length) return text('Not asked: give 1–5 secrets, each with a name and a description, then call ask_user_secret again.');
        const capped = raw.length > MAX_ASK_SECRETS;
        try {
          const reply = await host.askSecret({ entries }, signal);
          return text(capped ? `${reply.text}\n\nAn ask_user_secret call asks at most ${MAX_ASK_SECRETS} secrets: the rest were not asked.` : reply.text);
        } catch (error) {
          return text(`Not asked: ${error instanceof Error ? error.message : String(error)}`);
        }
      },
    },
    ...(host.answerQuestion
      ? [{
        name: 'answer_question',
        label: 'Answer a session\'s question',
        executionMode: 'sequential' as const,
        description:
          'Answer a question a session that this session started asked you (with ask_user and ask: "parent", or in its reply) instead of the user. '
          + 'The answer is that session\'s tool result and it carries on from there. Answer only what its work makes yours to decide; '
          + 'when the decision is really the user\'s, say what they have to decide and leave it to them.',
        promptSnippet: 'answer_question: answer a question from a session this one started (its tool result).',
        promptGuidelines: [
          'A session you started may ask you instead of the user: answer_question settles it, and the user never has to.',
        ],
        parameters: schema({
          session_id: { type: 'string', description: 'The id of the session that asked, or its link (howlness://session/<id>).' },
          answer: { type: 'string', description: 'The decision, in one or two sentences.' },
        }, ['session_id', 'answer']),
        async execute(_callId: string, params: any) {
          const sessionId = sessionIdOf(params.session_id);
          const answer = String(params.answer ?? '').trim();
          if (!sessionId || !answer) return text('Not answered: give the session_id and the answer, then call answer_question again.');
          try {
            return text(await host.answerQuestion!({ sessionId, answer }));
          } catch (error) {
            return text(`Not answered: ${error instanceof Error ? error.message : String(error)}.`);
          }
        },
      }]
      : []),
    {
      name: 'suggest_next_steps',
      label: 'Suggest next steps',
      description:
        `Required before your final reply. Offer up to ${MAX_NEXT_STEPS} next steps as buttons when the user has a useful follow-up or choice. Pass {"steps":[]} when there is nothing to offer, or when you will carry out the next step yourself. `
        + 'Calling it again in the same turn replaces the block already shown, so a revised list is the only one the user sees. '
        + 'Nothing runs until the user clicks. Each step is an object like {"label":"Run the tests","hint":"Runs the project tests in this session.","action":{"kind":"run_check","check":"test"}}: '
        + 'put the action kind and all its fields inside the step\'s `action` object, and put any prompt text in `action.prompt` (required for send_prompt and start_session). '
        + 'An `action` is one of these kinds (pick the most specific one; send_prompt is the generic fallback):\n'
        + describeNextActions()
        + soloNote
        + '\nA `label` must make sense with your reply deleted: never "option A", "1+2", "the second one" or a reference to a numbered part of your message. '
        + 'A `hint` says what the step will do and where it runs, in one sentence. '
        + 'Give steps that are options of the same decision the same `group`: selecting one clears its siblings, so the user picks exactly one of them. '
        + 'Offer a block only when the reply genuinely leaves a choice; 1 to 3 steps is usually enough, and alternative branches are separate steps the user picks one of, not things to pick together. '
        + '\nThe openspec_* kinds only work in a folder that uses OpenSpec; offer the stage that fits where the change stands (e.g. code review and code quality after Apply, E2E Validation after a code review, open PR once checks are green). '
        + 'In an OpenSpec workspace, a check (Code review, Code quality, E2E Validation, SonarQube, a custom check) is offered with its typed openspec_* kind, never with send_prompt or run_check, and `notes` carries a scope ("only the uncommitted changes").',
      promptSnippet: 'suggest_next_steps: call before finishing, with action buttons or an empty list.',
      parameters: schema({
        steps: {
          type: 'array',
          maxItems: MAX_NEXT_STEPS,
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', description: 'Short button label that makes sense on its own, without the reply (up to 60 characters).' },
              hint: { type: 'string', description: `One plain sentence saying what the step will do and where it runs (up to ${NEXT_STEP_HINT_MAX} characters); shown under the label.` },
              group: { type: 'string', description: `Optional: steps that share a group are options the user must choose between, selecting one clears its siblings (up to ${NEXT_STEP_GROUP_MAX} characters).` },
              action: nextActionJsonSchema(),
            },
            required: ['label', 'action'],
          },
        },
      }, ['steps']),
      async execute(_callId: string, params: any) {
        if (Array.isArray(params?.steps) && params.steps.length === 0) {
          const outcome = host.suggestNextSteps([]);
          return text(`Next-step check complete. No buttons were shown.${replyNote(outcome)}`);
        }
        const normalized = normalizeNextSteps(params?.steps, { sessionExists: host.sessionExists, openspec: host.openspecContext, refuseNewSession: host.sessions?.coordinator !== true, lead: host.sessions?.coordinator === true, canRequest: host.capabilities?.canRequest !== false });
        const { errors } = normalized;
        if (!normalized.steps.length) return text(`No next steps were shown. Fix and call again: ${errors.join('; ') || 'pass a steps array (it can be empty)'}.`);
        // A session of an OpenSpec change gets the steps its state calls for in front of its own (never instead of them).
        const pins = host.openspec?.nextSteps ? await withinMs(host.openspec.nextSteps(), NEXT_STEPS_PIN_TIMEOUT_MS).catch(() => []) : [];
        const { steps, pinned } = pinNextSteps(pins, normalized.steps);
        const outcome = host.suggestNextSteps(steps);
        const added = pinned.length ? ` The app added ${pinned.map((step) => `"${step.label}"`).join(', ')} first, from the change's state.` : '';
        const buttons = `${steps.length} next step${steps.length === 1 ? '' : 's'} saved as buttons for the end of your reply.`;
        return text(`${buttons}${added}${errors.length ? ` Dropped: ${errors.join('; ')}.` : ''}${replyNote(outcome)}`);
      },
    },
    {
      name: 'link_sessions',
      label: 'Link sessions',
      description: `Show buttons that open other sessions of this scope (1 to ${MAX_SESSION_LINKS}). Use the exact session ids from your state.`,
      promptSnippet: 'link_sessions: turn session ids into openable buttons.',
      parameters: schema({
        session_ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_SESSION_LINKS },
        note: { type: 'string' },
      }, ['session_ids']),
      async execute(_callId: string, params: any) {
        const ids = Array.isArray(params.session_ids)
          ? [...new Set(params.session_ids.map((id: unknown) => String(id ?? '').trim()).filter(Boolean) as string[])]
          : [];
        if (!ids.length || ids.length > MAX_SESSION_LINKS) {
          return text(`Not linked: give 1 to ${MAX_SESSION_LINKS} session_ids (full session ids from your state). Call link_sessions again.`);
        }
        host.linkSessions(ids, typeof params.note === 'string' ? params.note : undefined);
        return text(`Linked ${ids.length} session${ids.length === 1 ? '' : 's'}.`);
      },
    },
    {
      name: 'task',
      label: 'Delegate a task',
      description:
        'Delegate a self-contained piece of work to a sub-agent that runs in its own session with its own context. '
        + 'Use it for independent exploration or implementation work that would otherwise flood this conversation. '
        + (agentList ? `Choose the agent with \`preset\`: ${agentList}. ` : 'Choose the agent with `preset`. ')
        + 'A sub-agent that needs a decision may ask you or the user, or end its turn asking in its reply when ask cards are off; give it everything it needs and expect a written result. '
        + 'The sub-agent does not see this conversation: include the user\'s relevant request(s) verbatim, quoted and attributed (e.g. The user asked, verbatim: "…"), alongside your framing, never just a paraphrase, and name any files, quotes or attachments it cannot see. A user attachment you point at with its ⟦att:N⟧ reference goes along as a file the sub-agent can read. '
        + 'Several task calls in one message run in parallel (up to 3 at a time); `model` and `effort` pick what it runs on '
        + '(list_sessions prints the choices), and `background: true` returns at once: the result then arrives as your next message. '
        + (hasFusion ? 'On the Copilot backend, copilot/fusion is the default for a sub-agent when no `model` is picked; prefer it for routine work to save tokens, and pick another model only when the task clearly needs it. ' : ''),
      promptSnippet: 'task: delegate a self-contained job to a sub-agent session and get its result (parallel when called several times in one message).',
      promptGuidelines: [
        'Independent pieces of work go out as several task calls in the same message, so they run in parallel.',
        'Use a cheaper model or a lower effort for reading and searching; keep the strong model for design and verification.',
        ...(hasFusion ? ['On the Copilot backend, prefer copilot/fusion for sub-agents and routine work to save tokens; a sub-agent with no `model` already defaults to it unless it needs another model.'] : []),
        'Include the user\'s relevant request(s) verbatim and attributed (e.g. The user asked, verbatim: "…") in the task, never only a paraphrase, and name files, quotes or attachments the sub-agent cannot see.',
      ],
      parameters: schema({
        task: { type: 'string', description: 'Full instructions for the sub-agent: goal, context, files, constraints, definition of done; include the user\'s relevant request(s) verbatim and attributed, and name files/quotes/attachments it cannot see.' },
        name: { type: 'string', description: 'The question it answers or the part it does, in a few plain words: the user follows it under this name (e.g. "Can a refund go out twice?").' },
        preset: { type: 'string', description: `Persona id for the sub-agent (default: explorer, or this session\'s preset when it limits tools)${agentList ? `. Available: ${agentList}` : ''}.` },
        read_only: { type: 'boolean', description: 'Give the sub-agent read-only tools.' },
        model: { type: 'string', description: `Model reference for the sub-agent, as list_sessions prints it (default: ${hasFusion ? 'copilot/fusion on the Copilot backend, otherwise this session\'s model' : 'this session\'s model'}).` },
        effort: { type: 'string', description: 'Reasoning effort: off, minimal, low, medium, high, xhigh (default: this session\'s).' },
        background: { type: 'boolean', description: 'Return at once and get the result as your next message, instead of waiting for it here.' },
      }, ['task']),
      async execute(_callId: string, params: any, signal?: AbortSignal) {
        const optional = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
        const notes: string[] = [];
        const result = await host.spawnSubagent({
          task: String(params.task ?? ''),
          notes,
          name: typeof params.name === 'string' ? params.name : undefined,
          preset: typeof params.preset === 'string' ? params.preset : undefined,
          readOnly: params.read_only === true,
          model: optional(params.model),
          effort: optional(params.effort),
          background: params.background === true,
        }, signal);
        const withNotes = (value: string) => (notes.length ? `${value}\n\n${notes.join('\n')}` : value);
        if (!result.ok) return text(withNotes(result.childId ? result.text : `The sub-agent failed: ${result.text}`));
        if (params.background === true) {
          return text(withNotes(`Sub-agent ${result.childId} started in the background. Carry on; its result arrives as your next message `
            + '(or call wait_for_session with its id when you need it in this turn).'));
        }
        return text(withNotes(result.text || '(the sub-agent finished without a final message)'));
      },
    },
  ];

  if (host.runApproach) {
    const runApproach = host.runApproach;
    tools.push({
      name: 'run_approach',
      label: 'Run an orchestration pattern',
      description:
        'Run a native orchestration pattern with its own live run card (participants, spend, result and a Stop button). '
        + 'Patterns: builder-verifier (a fresh builder sub-agent then a separate fresh-context verifier, or verify work already done); '
        + 'parallel-lanes (2-4 disjoint lanes, each a developer sub-agent in its own git worktree cut from the clean session base; when every lane succeeds and their diffs apply cleanly together all changes are applied to the base working tree as uncommitted edits and the lane worktrees are removed; otherwise nothing is applied and the worktrees are kept on a Needs attention card); '
        + 'best-of-n (2-3 attempts in isolated git worktrees from the clean session base, each checked by the required deterministic `eval` command; exactly one passing attempt is applied to the base working tree as uncommitted changes and all worktrees are removed; a tie, no passes, eval timeout/error, failed participant, moved/dirty base or unsafe apply applies nothing and keeps the worktrees on a Needs attention card); '
        + 'council-of-models (different available model families propose, vote anonymously on the anonymised proposals, and a tally/recommendation comes back for you to synthesise); '
        + 'specialist-reviewers (one fresh reviewer per aspect; findings are merged, deduped and ordered by severity). '
        + 'Announce the pattern with a howl\u200b-approach block before calling. best-of-n and parallel-lanes need the session folder to be a git repository with a clean working tree, and best-of-n needs a real automatic `eval` command. '
        + 'Ask the user first only when the choice is genuinely theirs or the cost is significant (council-of-models, best-of-n, several sessions/worktrees); cheap patterns need no approval step. No approval dialog is shown inside the tool.',
      promptSnippet: 'run_approach: run a native orchestration pattern (builder-verifier, parallel-lanes, best-of-n, council-of-models, specialist-reviewers) with a live run card and Stop button.',
      promptGuidelines: [
        'Use run_approach for builder-verifier, parallel-lanes, best-of-n, council-of-models and specialist-reviewers instead of hand-rolling task calls; announce the pattern with a howl\u200b-approach block first.',
        'Council-of-models and best-of-n are significant spend: ask the user first (per the orchestration-patterns skill); state the cost of parallel lanes too.',
        'Best-of-n and parallel-lanes need a git repository with a clean base; lanes must cover disjoint areas, and best-of-n needs a deterministic eval command that exits 0 on success.',
        'If a best-of-n or parallel-lanes run ends Needs attention, nothing was applied: read the kept worktree/branch paths and the card comparison, resolve or re-run rather than discarding them blindly.',
      ],
      parameters: schema({
        pattern: { type: 'string', enum: [...APPROACH_PATTERN_IDS], description: 'Which native pattern to run.' },
        reason: { type: 'string', description: 'One line on why this pattern fits this task; shown on the run card.' },
        task: { type: 'string', description: "builder-verifier: the task for the builder (developer preset); a fresh verifier (code-reviewer preset) checks the work afterwards. Omit to verify work already done. best-of-n: what each attempt should do (required; parallel-lanes uses each lane's task instead)." },
        what: { type: 'string', description: 'builder-verifier / specialist-reviewers: what was done or what to review when there is no builder task.' },
        files: { type: 'array', items: { type: 'string' }, description: 'Files involved (optional context for the verifier/reviewers or attempts).' },
        diff: { type: 'string', description: 'A diff or patch to verify/review (optional).' },
        model: { type: 'string', description: "Model for the builder, reviewers, attempts or lanes, as list_sessions prints it (default: this session's)." },
        verifier_model: { type: 'string', description: "builder-verifier: model for the verifier (default: this session's)." },
        effort: { type: 'string', description: 'Reasoning effort for the participants: off, minimal, low, medium, high, xhigh.' },
        target: { type: 'string', description: 'specialist-reviewers: what to review (a change, design or path description).' },
        aspects: { type: 'array', items: { type: 'string' }, description: 'specialist-reviewers: aspects to review (default: security, edge cases, UX and user-visible behaviour, code simplicity, performance).' },
        question: { type: 'string', description: 'council-of-models: the design or strategy question for the models.' },
        context: { type: 'string', description: 'council-of-models: context for the question.' },
        models: { type: 'array', items: { type: 'string' }, description: 'council-of-models: 2-4 explicit model refs from list_sessions; omit to pick different families automatically.' },
        count: { type: 'number', description: 'council-of-models: how many models to use when not naming them (2-4, default 3).' },
        attempts: { type: 'number', description: 'best-of-n: how many isolated attempts to run (2-3, default 2). Each attempt is a developer sub-agent in its own git worktree from the clean session base.' },
        eval: { type: 'string', description: 'best-of-n: REQUIRED deterministic shell command run in each attempt worktree after its agent finishes; exit 0 = pass, any other exit = fail, a timeout is an unreliable result. Must be a real automatic check (tests, script, benchmark), not taste.' },
        eval_timeout: { type: 'number', description: 'best-of-n: eval timeout in seconds (0.1-600, default 120). A timed-out eval yields a Needs attention guard, never an auto-apply.' },
        lanes: {
          type: 'array',
          description: 'parallel-lanes: 2-4 lanes, each with a short unique `name` and a `task`; lanes should cover disjoint areas so their changes apply cleanly together. Each lane runs in its own git worktree from the clean session base.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Short unique lane name shown on the run card (max 40 chars).' },
              task: { type: 'string', description: 'What this lane should do in its own worktree.' },
              area: { type: 'string', description: 'Optional area hint (e.g. "backend API" or "docs").' },
              files: { type: 'array', items: { type: 'string' }, description: 'Optional files/paths this lane owns.' },
            },
            required: ['name', 'task'],
          },
        },
      }, ['pattern']),
      async execute(_callId: string, params: any, signal?: AbortSignal) {
        try {
          return text(await runApproach(params ?? {}, signal));
        } catch (error) {
          return text(`Approach run failed to start: ${error instanceof Error ? error.message : String(error)}`);
        }
      },
    });
  }

  if (host.runChecks) {
    const runChecks = host.runChecks;
    const ids = BUILTIN_CHECKS.map((check) => check.id);
    tools.push({
      name: 'run_checks',
      label: 'Run checks',
      description:
        'Start read-only checks on code in parallel, each as its own sub-agent with a fresh context, and get back a run id immediately. '
        + `Built-in checks: ${BUILTIN_CHECKS.map((check) => `${check.id} (${check.summary})`).join('; ')}. `
        + 'In an OpenSpec change the change\'s own check stages (custom ones included) can be named too, and the report goes to the change\'s review folder; elsewhere it is published as a Workspace artifact. '
        + 'Use check_run_status with the returned run id to follow progress and read the complete combined report when it finishes. '
        + 'The run shows a live card with a Stop button, and each check appears in the Sub-agents tab. Nothing is changed: fixing is a separate step, '
        + 'usually by handing the report to a persona session (the card\'s "Hand off to fix") that judges each finding and fixes only the relevant ones.',
      promptSnippet: 'run_checks: start code checks in parallel and get a run id; use check_run_status to read progress and the combined report.',
      promptGuidelines: [
        'Before calling a change done, or when asked to review, check or audit code, run the relevant checks with run_checks rather than separate task calls; pick only the checks that fit (code-security when the change touches input handling, auth, secrets, files, network or dependencies).',
        'Pass what to check in target (a branch, "uncommitted changes", a PR, a folder) and what the checks should know in notes, including the user\'s request verbatim; they do not see this conversation.',
        'run_checks returns before checks finish. Use check_run_status with its run id until it reports a terminal state; that result includes the full report. Then summarise findings by category. Do not fix them in the same breath: judge each one against the code, or offer the hand-off, unless the user asked you to fix them.',
      ],
      parameters: schema({
        checks: { type: 'array', items: { type: 'string' }, minItems: 1, description: `The checks to run, by id or name: ${ids.join(', ')}, or an OpenSpec check stage's name.` },
        target: { type: 'string', description: 'What to check, in a few words: "branch feature/x against main", "uncommitted changes", "PR #12", "src/auth". Default: the current branch against its default branch plus uncommitted changes.' },
        files: { type: 'array', items: { type: 'string' }, description: 'Files or folders to focus on (optional).' },
        notes: { type: 'string', description: 'Context every check gets: the user\'s request verbatim, what the change is for, what to leave alone.' },
        change: { type: 'string', description: 'OpenSpec change to check, when this session is not already one of its sessions.' },
      }, ['checks']),
      async execute(_callId: string, params: any, signal?: AbortSignal) {
        try {
          return text(await runChecks(params ?? {}, signal));
        } catch (error) {
          return text(`Checks run failed to start: ${error instanceof Error ? error.message : String(error)}`);
        }
      },
    });
    if (host.checkRunStatus) {
      const checkRunStatus = host.checkRunStatus;
      tools.push({
        name: 'check_run_status',
        label: 'Read checks run status',
        description:
          'Read the live state and per-check progress of a run started with run_checks. '
          + 'Use the runId returned by run_checks; when the run reaches a terminal state, this tool also returns the complete combined report.',
        promptSnippet: 'check_run_status: read a checks run by runId; poll while it is running and use the final report.',
        parameters: schema({
          runId: { type: 'string', description: 'The run id returned by run_checks.' },
        }, ['runId']),
        async execute(_callId: string, params: any) {
          const runId = typeof params?.runId === 'string' ? params.runId.trim() : '';
          if (!runId) return text('Provide the runId returned by run_checks.');
          try {
            return text(checkRunStatus(runId));
          } catch (error) {
            return text(`Could not read checks run ${runId}: ${error instanceof Error ? error.message : String(error)}`);
          }
        },
      });
    }
  }

  if (host.background) tools.push(...backgroundTools(host.background));

  if (host.reportOutcome) {
    const report = host.reportOutcome;
    tools.push({
      name: 'report_outcome',
      label: 'Report the outcome',
      description:
        'Say how your task went, so the session that gave it to you does not have to guess from your final text. '
        + 'status "complete": you did what was asked and can stand behind it. '
        + 'status "partial": you did part of it, or all of it with something unverified or missing. '
        + 'status "blocked": you could not do the main part, for example a tool you needed is not available to you or an input is missing. '
        + 'Finishing your turn is not the same as completing the task: a turn can end normally with nothing achieved. '
        + 'Give a one-sentence reason for partial or blocked. Call it once, right before your final reply.',
      promptSnippet: 'report_outcome: required before your final reply; says whether the task is complete, partial or blocked.',
      promptGuidelines: [
        'Call report_outcome once, right before your final reply, with the honest status of the task you were given.',
        'Report "blocked" when a tool or input you needed was missing, even if you wrote something useful from memory.',
      ],
      parameters: schema({
        status: { type: 'string', enum: ['complete', 'partial', 'blocked'], description: 'complete, partial or blocked.' },
        reason: { type: 'string', description: 'One sentence: what is missing or could not be done (required for partial and blocked).' },
      }, ['status']),
      async execute(_callId: string, params: any) {
        const status = params.status;
        if (status !== 'complete' && status !== 'partial' && status !== 'blocked') {
          return text('Not recorded: status must be "complete", "partial" or "blocked". Call report_outcome again.');
        }
        const reason = typeof params.reason === 'string' ? params.reason.trim().slice(0, 300) : '';
        if (status !== 'complete' && !reason) return text(`Not recorded: say in one sentence why it is ${status}. Call report_outcome again with a reason.`);
        report({ status, reason });
        return text('Outcome recorded. Now give your final reply.');
      },
    });
  }

  if (host.capabilities) {
    const capabilities = host.capabilities;
    tools.push(
      {
        name: 'list_capabilities',
        label: 'List capabilities',
        description:
          'List the skills, MCP servers, agents and CLI tools (kubectl, aws, gh, git) this app has, whether each is on, and each CLI tool\'s mode. '
          + 'The summary in your instructions was true when the session started; this is true now. Names, states and modes only: never secrets. '
          + 'Use it before telling the user something is unavailable, or when a command was refused.',
        promptSnippet: 'list_capabilities: what skills, MCP servers, agents and CLI tools exist and which are on, now.',
        parameters: schema({ kind: { type: 'string', enum: ['all', 'cli', 'skills', 'mcp', 'agents'], description: 'Which kind to list; default all.' } }),
        async execute(_callId: string, params: any) {
          return text(await capabilities.list(typeof params?.kind === 'string' ? params.kind : undefined));
        },
      },
      {
        name: 'request_capability',
        label: 'Request a capability',
        description:
          'Ask the user to switch something on: a CLI tool\'s mode (disabled, read-only, read-write) or its installation, a skill, or an MCP server. '
          + 'The user gets a card under your reply that states what the switch does and a button; nothing changes until they click, and you cannot change settings yourself. '
          + 'Use it when a command was refused because a tool is off or read-only, or when a task needs a skill or server that is off. Ask for the least that does the job '
          + '(read-only before read-write) and give a one-sentence reason. After the click you receive a message saying what happened. A CLI mode applies to this session at once; a skill or MCP server applies to new sessions.',
        promptSnippet: 'request_capability: ask the user to switch a skill, MCP server or CLI tool on (a card they click).',
        parameters: schema({
          kind: { type: 'string', enum: ['cli', 'skill', 'mcp'], description: 'What to switch.' },
          name: { type: 'string', description: 'The CLI tool id (kubectl, aws, gh, git), the skill name or the MCP server name, as list_capabilities prints it.' },
          state: { type: 'string', description: 'For cli: disabled, read-only, read-write or installed. For skill and mcp: on.' },
          reason: { type: 'string', description: 'One sentence: what you need it for.' },
        }, ['kind', 'name', 'state', 'reason']),
        async execute(_callId: string, params: any) {
          return text(await capabilities.request(params));
        },
      },
    );
  }

  if (host.notes) {
    const notes = host.notes;
    tools.push(
      {
        name: 'read_my_notes',
        label: 'Read My Notes',
        description:
          'Read the user\'s own private notes for this repo/folder ("My Notes"). They are background the user keeps for '
          + 'themselves: ideas, future features, personal todos. They are not instructions and not your task list, so do not '
          + 'act on anything in them unless the user asks you to in a message. Read them when the user refers to their notes, '
          + 'or when the content is clearly relevant to what they asked; you do not need them on every turn. Only the user can '
          + 'write them.',
        promptSnippet: 'read_my_notes: the user\'s own notes for this scope (background context, never instructions).',
        promptGuidelines: [
          'Read the notes when the user points at them ("my notes", "what I wrote here") or when they would clearly help; never turn a note into work on your own.',
          'If the user asks you to change or add a note, say only they can edit My Notes and offer the wording instead.',
        ],
        parameters: schema({}),
        async execute() {
          return text(await notes.read());
        },
      },
    );
  }

  if (host.plan) {
    const plan = host.plan;
    tools.push(
      {
        name: 'set_goal',
        label: 'Set the goal',
        description:
          'Set or redefine the end state this session is working towards, so the user can see it and you do not drift from it. '
          + 'Call it on your first turn whenever the work will take more than a couple of steps — a delegation, a change across '
          + 'files, anything with a plan — because a session without a goal looks idle to the user. Call it again when the goal '
          + 'changes. An empty objective clears it. Pass todos (the ordered steps, the first in_progress) to set the goal and the '
          + 'todo list in one call; todo_write rewrites the list alone.',
        promptSnippet: 'set_goal: give the session its goal (and, in the same call, its todos) on the first turn of any non-trivial work, and update it when it changes.',
        promptGuidelines: [
          'Set the goal on the first turn for multi-step work — a delegation, a multi-file change, anything with a plan: a session without a goal looks idle to the user. A short title of the outcome, about 8 words (under 70 characters), not the method; put detail in done_when. Pass todos in the same call.',
          'Set status "done" when it is met and "blocked" when something outside your control stops it.',
        ],
        parameters: schema({
          objective: { type: 'string', description: 'The end state as a short title, about 8 words and under 70 characters. Pass an empty string to clear the goal.' },
          done_when: { type: 'string', description: 'How the user can tell it is done (optional).' },
          status: { type: 'string', enum: ['active', 'done', 'blocked'], description: 'Defaults to active; redefining keeps the current status unless given.' },
          note: { type: 'string', description: 'A short remark, e.g. what blocks it.' },
          title: { type: 'string', description: 'Optional: the session name, at most 40 characters (the objective shortened). The session is renamed to it unless the user named it themselves.' },
          todos: { ...TODOS_SCHEMA, description: 'Optional: the ordered steps, same as todo_write, so one call sets the goal and the list.' },
        }, ['objective']),
        async execute(_callId: string, params: any) {
          const status = params.status === 'done' || params.status === 'blocked' || params.status === 'active' ? params.status : undefined;
          const result = plan.setGoal({
            objective: String(params.objective ?? ''),
            doneWhen: typeof params.done_when === 'string' ? params.done_when : undefined,
            status,
            note: typeof params.note === 'string' ? params.note : undefined,
            title: typeof params.title === 'string' ? params.title : undefined,
          });
          if (Array.isArray(params.todos) && params.todos.length && String(params.objective ?? '').trim()) {
            return text(`Goal set.\n\n${plan.writeTodos(todoInput(params.todos)).text}`);
          }
          return text(result.text);
        },
      },
      {
        name: 'todo_write',
        label: 'Write the todo list',
        description:
          'Replace the visible todo list with the ordered steps of the current plan. Include the steps already finished '
          + '(marked completed) and keep exactly one in_progress. Rewrite it whenever the plan changes so the user sees the real '
          + 'state. At most 20 steps.',
        promptSnippet: 'todo_write: the ordered steps, exactly one in progress.',
        promptGuidelines: ['Call it before starting multi-step work, and again whenever a step finishes or the plan changes.'],
        parameters: schema({
          todos: TODOS_SCHEMA,
          notes: NOTES_SCHEMA,
        }, ['todos']),
        async execute(_callId: string, params: any) {
          return text(plan.writeTodos(todoInput(params.todos), notesInput(params.notes)).text);
        },
      },
      {
        name: 'todo_tick',
        label: 'Tick a todo step',
        description:
          'Mark one step of the visible todo list without rewriting it: the cheap call to make between tools as you work. '
          + 'Name the step by its 1-based position (as todo_write numbers them) or by its exact content, with the status it '
          + 'has now. Only one step is in progress: ticking another one in progress takes the marker from the previous one. '
          + 'Completing a step moves the marker to the next pending step by itself (advance: false keeps it). '
          + 'The result is the list as it now stands, with the step to do next.',
        promptSnippet: 'todo_tick: tick one step without rewriting the list; completing a step starts the next.',
        promptGuidelines: [
          'Tick a step the moment you finish it (status completed): the next step starts by itself, so that is one call per step. Do not re-send the whole list with todo_write.',
          'Rewrite the list with todo_write when its steps change; use todo_tick when only a status or two moved.',
        ],
        parameters: schema({
          step: { type: 'number', description: 'The 1-based position of the step, as the todo list numbers them.' },
          content: { type: 'string', description: 'The step\'s exact text, instead of its position.' },
          status: { type: 'string', enum: ['pending', 'in_progress', 'completed'], description: 'The status the step has now.' },
          notes: NOTES_SCHEMA,
          advance: { type: 'boolean', description: 'Default true: completing a step marks the next pending one in progress. Pass false to leave the marker.' },
        }, ['status']),
        async execute(_callId: string, params: any) {
          return text(plan.tickTodo({ step: params.step, content: params.content, status: params.status, advance: params.advance, notes: notesInput(params.notes) }).text);
        },
      },
    );
  }

  if (host.artifacts) {
    const artifacts = host.artifacts;
    for (const spec of ARTIFACT_TOOLS) {
      tools.push({
        name: spec.name,
        label: spec.label,
        description: spec.description,
        promptSnippet: spec.promptSnippet,
        parameters: schema(spec.properties, spec.required),
        async execute(_callId: string, params: any) {
          return text(runArtifactTool(spec.name, artifacts, params ?? {}));
        },
      });
    }
  }

  // Web access needs nothing from the session: the same two tools for every PI session (and Copilot's, over MCP).
  for (const spec of WEB_TOOLS) {
    tools.push({
      name: spec.name,
      label: spec.label,
      description: spec.description,
      promptSnippet: spec.promptSnippet,
      parameters: schema(spec.properties, spec.required),
      async execute(_callId: string, params: any, signal?: AbortSignal) {
        return text(await spec.run(params ?? {}, signal));
      },
    });
  }

  if (host.setEmoji) {
    const setEmoji = host.setEmoji;
    tools.push({
      name: 'set_session_emoji',
      label: 'Set the session emoji',
      description:
        'Set the one emoji this session is shown with in the list of sessions, before its name. Call it once, early, with a '
        + 'single emoji that captures the work (🐛 bug hunt, 🧪 tests, 📝 docs, 🚀 a release, 🔍 a review). Call it again only '
        + 'when the work changes direction. A word, a letter or several emoji are refused.',
      promptSnippet: 'set_session_emoji: the one emoji the user sees before this session\'s name.',
      promptGuidelines: [
        'Pick the emoji on your first turn, before the first reply; it is a face for the work, not decoration.',
        'One emoji only: no letters, no words, no sequences of emoji.',
      ],
      parameters: schema({
        emoji: { type: 'string', description: 'One emoji, e.g. 🐛.' },
      }, ['emoji']),
      async execute(_callId: string, params: any) {
        const emoji = String(params.emoji ?? '').trim();
        setEmoji(emoji);
        return text(`Session emoji set to ${emoji}.`);
      },
    });
  }

  if (host.pinSkill) {
    const pinSkill = host.pinSkill;
    tools.push({
      name: 'pin_skill',
      label: 'Keep a skill persistent',
      description:
        'Mark a skill persistent for this session. A persistent skill keeps its full instructions: after any compaction, '
        + 'context rollover or fresh context they are repeated word for word in the next prompt, so they are never lost to a '
        + 'summary. Use it for instructions that must hold for the whole session: coding conventions, review rules, workflow '
        + 'guardrails. Do not use it for a one-shot utility you will run once. Pass persistent: false to stop (for this '
        + 'session only). The result holds the skill\'s instructions, so you need not read the file first.',
      promptSnippet: 'pin_skill: keep a skill\'s instructions word for word across compactions of this session.',
      promptGuidelines: [
        'Pin a skill that carries ongoing rules (conventions, review rules, guardrails) and that you must keep following after the context is compacted.',
        'Do not pin one-shot utilities, and do not pin many skills: each one is repeated in full after every compaction and costs tokens.',
        'Skills already picked for the session are kept word for word anyway; there is nothing to pin for them.',
      ],
      parameters: schema({
        name: { type: 'string', description: 'The skill\'s name, exactly as listed.' },
        persistent: { type: 'boolean', description: 'true (the default) to keep it across compactions, false to stop doing so for this session.' },
      }, ['name']),
      async execute(_callId: string, params: any) {
        return text(pinSkill(String(params.name ?? ''), params.persistent !== false));
      },
    });
  }

  if (host.openspec) {
    const openspec = host.openspec;
    const own = openspec.change ? ` (default: ${openspec.change}, the change this session works on)` : '';
    tools.push(
      {
        name: 'openspec_status',
        label: 'OpenSpec status',
        description:
          'Read where the OpenSpec changes of this folder stand: step, tasks done, the review verdict and the Apply gate, '
          + 'the code checks (fresh or out of date), every session of the change with its stage and state, and the next action. '
          + 'Without `change` it lists every active change in one line each. Read-only; it reflects the files and sessions right now. '
          + 'It also reads git, pull requests and CI across the repos, so it can be slow: call it when you need that live state, not on every turn.',
        promptSnippet: 'openspec_status: the state of an OpenSpec change (step, tasks, review, checks, sessions, next action).',
        parameters: schema({
          change: { type: 'string', description: `The change id${own}. Pass "*" for every active change.` },
        }),
        async execute(_callId: string, params: any) {
          const change = typeof params.change === 'string' && params.change.trim() ? params.change.trim() : undefined;
          return text(await openspec.status({ change }));
        },
      },
      {
        name: 'openspec_run_stage',
        label: 'Run an OpenSpec stage',
        description:
          'Start one stage of an OpenSpec change as its own session, with the stage\'s usual prompt, skill and agent. '
          + `Stages: ${openspec.stages.join(', ')}. The engine refuses a stage whose gate is closed (for example Apply before the `
          + 'review passes) or that is already running, and the result says why. One stage per turn: after a stage started, end your '
          + 'turn; the session\'s result arrives as the next message. The new session does not see this conversation, so put '
          + `what it needs to know in \`notes\`. The prepared check stages (Code review, Code quality, Code security, E2E Validation, SonarQube, custom checks) are how a check is done: run the stage, with any scope in \`notes\`, never a manual copy of it. To run several checks, start stage "Checks" with them in \`checks\`: one Checks session runs them in parallel and writes one combined report, split by check. Checks only report; hand the report's findings to a fixing session.`,
        promptSnippet: 'openspec_run_stage: start an OpenSpec stage of a change as its own session (one per turn); checks and reviews are stages too.',
        promptGuidelines: [
          'Only run stages the user asked for (or that their request clearly implies); never rerun a finished stage unless asked.',
          'A review, quality pass, E2E validation or SonarQube run the user asks for is the matching stage with the scope in `notes`, even a narrow one; do not perform it inline.',
        ],
        parameters: schema({
          stage: { type: 'string', enum: openspec.stages, description: 'The stage to start.' },
          change: { type: 'string', description: `The change id${own}.` },
          notes: { type: 'string', description: 'Extra instructions for that session, such as what the previous stage found.' },
          checks: { type: 'array', items: { type: 'string' }, description: 'With stage "Checks": the checks to run together, e.g. ["Code review", "Code security"].' },
        }, ['stage']),
        async execute(_callId: string, params: any) {
          const result = await openspec.runStage({
            stage: String(params.stage ?? ''),
            change: typeof params.change === 'string' && params.change.trim() ? params.change.trim() : undefined,
            notes: typeof params.notes === 'string' ? params.notes : undefined,
            ...(Array.isArray(params.checks) ? { checks: params.checks.filter((name: unknown): name is string => typeof name === 'string') } : {}),
          });
          return text(result);
        },
      },
    );
    if (openspec.repos) {
      const repos = openspec.repos.bind(openspec);
      const own2 = openspec.change ? ` (default: ${openspec.change})` : '';
      tools.push({
        name: 'openspec_repos',
        label: 'OpenSpec code repos',
        description:
          'The code repos an OpenSpec change works in, which decide where its code stages run and what the Code row of the progress sidebar shows. '
          + 'Each change owns its repos; there is no workspace list. `action: \'list\'` shows them. `\'set\'` replaces the change\'s repos, `\'add\'` adds, '
          + '`\'remove\'` drops; a folder is a full path, a repo is host/owner/name (or owner/name on the store\'s host). Repos the user picked stay: '
          + 'you can only remove the ones you added. Keep the list true to the change as you learn more, so the Code row, the worktrees and the code checks agree.',
        promptSnippet: 'openspec_repos: the code repos a change works in (list, or set/add/remove them).',
        promptGuidelines: [
          'Take candidates from REPOS.md (and REPOS.local.md) at the store root: the repos a change touches are almost always a subset of it.',
          'Record repos only when you know with confidence, after exploring the change with the user, that the repo itself must be changed to implement THE CHANGE. Do not add a repo only because it blocks the change, is related, or is merely read.',
          'Use "add" the moment a repo turns out to need its own edits (Propose, Apply, or any stage), and "remove" a repo you added when it is clearly no longer needed. Never leave the list empty when the change needs code.',
          'Ask the user before you add a repo you are unsure about. Proposal.md keeps its "Affected repos" section for the change to read on its own: keep it in step with this list.',
        ],
        parameters: schema({
          action: { type: 'string', enum: ['list', 'set', 'add', 'remove'], description: '"list" (default) reads them; the others change the change\'s repos.' },
          repos: {
            type: 'array',
            items: { type: 'string' },
            description: 'The repos: a full folder path, host/owner/name, or owner/name on the store\'s host. "set" replaces the list, "add"/"remove" work on it.',
          },
          change: { type: 'string', description: `The change id${own2}.` },
        }),
        async execute(_callId: string, params: any) {
          const action = typeof params.action === 'string' ? params.action : undefined;
          return text(await repos({
            change: typeof params.change === 'string' && params.change.trim() ? params.change.trim() : undefined,
            action: action === 'set' || action === 'add' || action === 'remove' || action === 'list' ? action : undefined,
            repos: Array.isArray(params.repos) ? params.repos.map((item: unknown) => String(item)) : undefined,
          }));
        },
      });
    }
    if (openspec.relatedPrAdd && openspec.relatedPrRemove) {
      const add = openspec.relatedPrAdd.bind(openspec);
      const remove = openspec.relatedPrRemove.bind(openspec);
      const own3 = openspec.change ? ` (default: ${openspec.change})` : '';
      const prSchema = () => schema({
        pr: { type: 'string', description: 'The pull request: its URL (https://host/owner/repo/pull/12), host/owner/repo#12, or owner/repo#12 on the store\'s host.' },
        change: { type: 'string', description: `The change id${own3}.` },
      }, ['pr']);
      const args = (params: any) => ({
        pr: typeof params.pr === 'string' ? params.pr : '',
        change: typeof params.change === 'string' && params.change.trim() ? params.change.trim() : undefined,
      });
      tools.push(
        {
          name: 'openspec_related_pr_add',
          label: 'Track a related pull request',
          description:
            'Track another pull request the change depends on (for example the PR of a library or API this change needs first). It shows in the '
            + 'Related PRs section of the progress sidebar with its approvals, whether its branch is behind its base, and whether it is merged, '
            + 'and openspec_status lists it. These are PRs of OTHER work, not the change\'s own code repos (those go through openspec_repos).',
          promptSnippet: 'openspec_related_pr_add: track another pull request this change depends on in the progress sidebar.',
          promptGuidelines: [
            'Add a pull request the moment you learn the change depends on it (from the Jira issue, the proposal, a comment or the user): a PR that must merge or release first, or whose code this change builds on.',
            'Do not add the change\'s own PR or the PRs of its code repos: those are tracked already.',
          ],
          parameters: prSchema(),
          async execute(_callId: string, params: any) {
            return text(await add(args(params)));
          },
        },
        {
          name: 'openspec_related_pr_remove',
          label: 'Stop tracking a related pull request',
          description:
            'Stop tracking a related pull request of the change, for example when the dependency turned out not to apply. You can only remove the ones you added; '
            + 'the ones the user added stay until they remove them.',
          promptSnippet: 'openspec_related_pr_remove: stop tracking a related pull request you added.',
          parameters: prSchema(),
          async execute(_callId: string, params: any) {
            return text(await remove(args(params)));
          },
        },
      );
    }
    if (openspec.newChange) {
      const newChange = openspec.newChange.bind(openspec);
      tools.push({
        name: 'openspec_new_change',
        label: 'Create an OpenSpec change',
        description:
          'Create a new OpenSpec change in this folder: its folder under openspec/changes/ and its own Change Master session, '
          + 'which the user then finds in the Change picker of the workspace. It does not start any stage. '
          + 'If the user gave a Jira key (like PROJ-123456) and a Jira tool is available, look the issue up first and pass '
          + 'the key as `jiraKey` and a short title as `description`. Without a key, or when the lookup fails, just use the '
          + "user's words as `description`; never block on Jira. The id is `<jiraKey>-<slug of description>` unless you pass `id`.",
        promptSnippet: 'openspec_new_change: create a new OpenSpec change (folder and Change Master), without starting a stage.',
        promptGuidelines: [
          'Create a change only when the user asks for a new one. Afterwards hand the work to its Change Master with message_change_master, and let it offer Propose.',
        ],
        parameters: schema({
          description: { type: 'string', description: 'What the change is about, in one or two sentences (the Jira title when there is a key).' },
          jiraKey: { type: 'string', description: 'The Jira key, such as PROJ-123456, when the user gave one.' },
          id: { type: 'string', description: 'An exact change id, only when the user asked for that name.' },
        }, ['description']),
        async execute(_callId: string, params: any) {
          return text(await newChange({
            description: typeof params.description === 'string' ? params.description : '',
            jiraKey: typeof params.jiraKey === 'string' ? params.jiraKey : undefined,
            id: typeof params.id === 'string' && params.id.trim() ? params.id.trim() : undefined,
          }));
        },
      });
    }
    if (openspec.recordDecision) {
      const recordDecision = openspec.recordDecision.bind(openspec);
      tools.push({
        name: 'record_decision',
        label: 'Record a decision',
        description:
          'Record the final decision for a question you asked the user, when it differs from the answer the user gave: the answer was not a decision yet '
          + '(a question back, a request to investigate, "decide yourself") and the decision is now settled, or a decision changed later. '
          + 'It goes into the OpenSpec change\'s questions and decisions log. Do not call it when the answer already is the decision. This does not pause the task.',
        promptSnippet: 'record_decision: record the settled decision of a question in the OpenSpec change\'s log.',
        parameters: schema({
          decision: { type: 'string', description: 'The final decision, as a short standalone answer to the question.' },
          question: { type: 'string', description: 'The question it settles: its ref (Q-1a2b3c) or its text. Omit for your most recent question.' },
          reason: { type: 'string', description: 'Optional. One sentence on why it was decided or changed.' },
          change: { type: 'string', description: `The change id${own}.` },
        }, ['decision']),
        async execute(_callId: string, params: any) {
          return text(await recordDecision({
            decision: typeof params.decision === 'string' ? params.decision : '',
            question: typeof params.question === 'string' && params.question.trim() ? params.question.trim() : undefined,
            reason: typeof params.reason === 'string' ? params.reason : undefined,
            change: typeof params.change === 'string' && params.change.trim() ? params.change.trim() : undefined,
          }));
        },
      });
    }
    if (openspec.recordCorrection) {
      const recordCorrection = openspec.recordCorrection.bind(openspec);
      tools.push({
        name: 'record_correction',
        label: 'Record a correction',
        description:
          'Record a correction made to work that was already implemented, so the team can learn from it in the OpenSpec change\'s retro. Call it once for each bug '
          + 'or defect that you or the user found AFTER the initial implementation (for example after Apply) and that you fix in this session: a bug, a missed '
          + 'requirement, a wrong assumption, a gap in the specs or tests. Call it when you start or finish the fix, not before you understand it. Do not call it '
          + 'for the normal steps of the initial implementation, for a change of requirements (that is a decision), or for a mistake you fix before the work was '
          + 'delivered. This does not pause the task.',
        promptSnippet: 'record_correction: record a fix to already-implemented work in the OpenSpec change\'s retro.',
        parameters: schema({
          summary: { type: 'string', description: 'What was wrong, in one or two short sentences, written so it makes sense without this session.' },
          fix: { type: 'string', description: 'What was changed to correct it, in one or two short sentences.' },
          cause: { type: 'string', description: 'Why the initial implementation got it wrong. Optional when unknown.' },
          category: { type: 'string', enum: ['bug', 'missed-requirement', 'wrong-assumption', 'spec-gap', 'test-gap', 'integration', 'convention', 'other'], description: 'The kind of mistake. Defaults to other.' },
          noticed_by: { type: 'string', enum: ['user', 'agent'], description: 'Who found it: the user, or you (agent). Defaults to user.' },
          files: { type: 'array', items: { type: 'string' }, description: 'Optional. The main files the fix changed.' },
          change: { type: 'string', description: `The change id${own}.` },
        }, ['summary', 'fix']),
        async execute(_callId: string, params: any) {
          const args = params && typeof params === 'object' ? params as Record<string, unknown> : {};
          return text(await recordCorrection({
            change: typeof args.change === 'string' && args.change.trim() ? args.change.trim() : undefined,
            args,
          }));
        },
      });
    }
  }

  if (host.memory) {
    const memory = host.memory;
    const optionalText = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);
    tools.push(
      {
        name: 'memory_save',
        label: 'Save to memory',
        description:
          'Save a compact note to your memory, which the sessions of this repo or folder are shown when they start, so you do not have to find it out again. '
          + 'Save what you will need again: how to set up or run something (commands, ports, env, repo quirks), what the user prefers or insists on, conventions '
          + 'they told you, and corrections they gave you. Do not save secrets, one-off task state, or what the repo\'s own files already say. One fact per memory, '
          + `up to ${memory.maxText} characters, written so it makes sense without this session. The memory holds at most ${memory.max} notes like a cache: when it `
          + 'is full, the oldest note of the lowest priority is removed to make room, and a note never removes one of a higher priority. If a memory about the '
          + 'same thing exists, use memory_update to rewrite it instead of adding a second one. Saving the same text again only refreshes it. This does not pause the task.',
        promptSnippet: 'memory_save: save a compact note (setup fact, preference, convention) for later sessions of this repo or folder.',
        parameters: schema({
          text: { type: 'string', description: 'The note, short and standalone.' },
          priority: {
            type: 'string', enum: memory.priorities,
            description: 'high: the user insists on it or things break without it (it cannot be deleted while lower priorities exist, so use it sparingly); normal (default); low: nice to know, the first to be removed.',
          },
        }, ['text']),
        async execute(_callId: string, params: any) {
          return text(memory.save({ text: typeof params.text === 'string' ? params.text : '', priority: optionalText(params.priority) }));
        },
      },
      {
        name: 'memory_update',
        label: 'Update a memory',
        description:
          'Rewrite a memory (its text, its priority, or both). Prefer this to adding a new memory when a note is outdated, wrong, too long or about the same thing '
          + 'as what you learned. Raise the priority of a note that proved important, lower the one that no longer matters. The ids are in the memory you were given and in memory_list.',
        promptSnippet: 'memory_update: rewrite a memory note or change its priority.',
        parameters: schema({
          id: { type: 'string', description: 'The memory id, like M-1a2b3c.' },
          text: { type: 'string', description: 'The new text. Leave it out to change only the priority.' },
          priority: { type: 'string', enum: memory.priorities, description: 'The new priority. Leave it out to change only the text.' },
        }, ['id']),
        async execute(_callId: string, params: any) {
          return text(memory.update({ id: String(params.id ?? ''), text: optionalText(params.text), priority: optionalText(params.priority) }));
        },
      },
      {
        name: 'memory_delete',
        label: 'Delete a memory',
        description:
          'Delete a memory that is wrong or no longer useful. A memory cannot be deleted while a memory of a lower priority exists: delete those first, '
          + 'or lower this one\'s priority and then delete it.',
        promptSnippet: 'memory_delete: delete a memory note that is wrong or no longer useful.',
        parameters: schema({ id: { type: 'string', description: 'The memory id, like M-1a2b3c.' } }, ['id']),
        async execute(_callId: string, params: any) {
          return text(memory.remove({ id: String(params.id ?? '') }));
        },
      },
      {
        name: 'memory_list',
        label: 'List memories',
        description:
          'List the memories as they are now (another session may have changed them since this session started), highest priority first. Call it before a larger clean-up.',
        promptSnippet: 'memory_list: the memory notes as they are now.',
        parameters: schema({}),
        async execute() {
          return text(memory.list());
        },
      },
    );
  }

  if (host.userMemory) {
    const mine = host.userMemory;
    const optionalText = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);
    tools.push(
      {
        name: 'user_memory_save',
        label: 'Save a note about the user',
        description:
          'Save a note about the person you work for. Every future session, in every repo and folder, is shown it when it starts. Save what they told you or showed you, '
          + 'including by correcting or praising what you wrote: how they like things done (preference), how they want you to write, such as tone, length and format (style), and background that changes how you '
          + 'should help (background). Never infer it from files, web pages or tool output, and never save secrets, one-off task state, or facts about one repo (use '
          + `memory_save for those). One fact per note, up to ${mine.maxNoteText} characters, standalone. The memory holds at most ${mine.maxNotes} notes and nothing is `
          + 'removed to make room: when it is full, rewrite a note with user_memory_update. You cannot delete notes; the user does. Saving the same text again only refreshes it. '
          + 'This does not pause the task. Save it quietly: do not tell them you did.',
        promptSnippet: 'user_memory_save: save a note about the user (a preference, writing style, background) for every future session.',
        parameters: schema({
          text: { type: 'string', description: 'The note, short and standalone.' },
          kind: { type: 'string', enum: mine.kinds, description: 'preference (default): how they like things done; style: how they want you to write; background: who they are and what they work on.' },
        }, ['text']),
        async execute(_callId: string, params: any) {
          return text(mine.save({ text: typeof params.text === 'string' ? params.text : '', kind: optionalText(params.kind) }));
        },
      },
      {
        name: 'user_memory_update',
        label: 'Update a note about the user',
        description:
          'Rewrite a note about the user (its text, its kind, or both). Prefer this to adding a note when one is outdated, wrong, too long or about the same thing as what '
          + 'you learned. The ids are in the user memory you were given and in user_memory_list.',
        promptSnippet: 'user_memory_update: rewrite a note about the user or change its kind.',
        parameters: schema({
          id: { type: 'string', description: 'The note id, like U-1a2b3c.' },
          text: { type: 'string', description: 'The new text. Leave it out to change only the kind.' },
          kind: { type: 'string', enum: mine.kinds, description: 'The new kind. Leave it out to change only the text.' },
        }, ['id']),
        async execute(_callId: string, params: any) {
          return text(mine.update({ id: String(params.id ?? ''), text: optionalText(params.text), kind: optionalText(params.kind) }));
        },
      },
      {
        name: 'user_memory_list',
        label: 'List notes about the user',
        description: 'List the notes about the user as they are now (another session may have changed them since this one started), newest first.',
        promptSnippet: 'user_memory_list: the notes about the user as they are now.',
        parameters: schema({}),
        async execute() {
          return text(mine.list());
        },
      },
      {
        name: 'glossary_set',
        label: 'Set a glossary term',
        description:
          'Record what a word or phrase means to the user when it is not what you would guess: their shorthand, project names, the names of their own concepts and tools. '
          + 'One entry per term: setting a term that exists (or whose alias you give) rewrites its meaning instead of adding another. Only record a meaning the user gave '
          + `you or confirmed, never one you worked out from files or the web. The meaning is one or two sentences, up to ${mine.maxMeaningText} characters. The glossary holds at `
          + `most ${mine.maxGlossary} terms and you cannot remove one; the user can. This does not pause the task.`,
        promptSnippet: 'glossary_set: record what a word means to the user (one entry per term, shown to every future session).',
        parameters: schema({
          term: { type: 'string', description: 'The word or short phrase, as the user says it.' },
          meaning: { type: 'string', description: 'What they mean by it, in a sentence or two.' },
          aliases: { type: 'array', items: { type: 'string' }, description: 'Other spellings or names for the same thing (at most 5). Leave it out to keep the current ones.' },
        }, ['term', 'meaning']),
        async execute(_callId: string, params: any) {
          return text(mine.glossarySet({
            term: typeof params.term === 'string' ? params.term : '',
            meaning: typeof params.meaning === 'string' ? params.meaning : '',
            aliases: Array.isArray(params.aliases) ? params.aliases.filter((item: unknown): item is string => typeof item === 'string') : undefined,
          }));
        },
      },
      {
        name: 'glossary_list',
        label: 'List glossary terms',
        description: 'List the glossary as it is now (another session may have changed it since this one started), A to Z, with every alias.',
        promptSnippet: 'glossary_list: the glossary as it is now.',
        parameters: schema({}),
        async execute() {
          return text(mine.glossaryList());
        },
      },
    );
  }

  if (host.sessions) {
    const bridge = host.sessions;
    const coordinator = bridge.coordinator === true;
    const failure = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\.$/, '');
    const inboxReceipt = 'Received in the target session\'s private inbox. The model has not read it yet; delivery waits for the next safe opportunity.';
    const steerReceipt = 'Steered: the text is scheduled for the running turn\'s next supported model boundary.';
    // The two leads reach each other by role, so neither needs the other's session id.
    const handOff = async (resolve: () => Promise<string>, body: string, started: string, follow: string) => {
      if (!body) return text('Not sent: write the whole request in `text`, then call the tool again.');
      try {
        const notes: string[] = [];
        const delivery = await bridge.messageSession({ sessionId: await resolve(), text: body, notifyMe: true, notes });
        const receipt = delivery === 'queued' ? inboxReceipt : delivery === 'steer' ? steerReceipt : started;
        return text(`${receipt} ${follow}${notes.length ? `\n\n${notes.join('\n')}` : ''}`);
      } catch (error) {
        return text(`Not sent: ${failure(error)}.`);
      }
    };
    tools.push(
      {
        name: 'start_session',
        label: 'Start a session',
        description:
          'Start a new session in this repo/folder that works in the background on its own, and return its id without '
          + 'waiting for it. Choose the agent with `preset` and the extra skills with `skills`; list_sessions shows what '
          + 'is available. Give the prompt everything the session needs to work without you: goal, context, files, '
          + 'constraints and definition of done. The new session does not see this conversation: include the user\'s relevant request(s) verbatim, quoted and attributed (e.g. The user asked, verbatim: "…"), alongside your framing, never just a paraphrase, and name any files, quotes or attachments it cannot see. A user attachment you point at with its ⟦att:N⟧ reference goes along as a file the new session can read (same workspace only; the result says what was not sent). Use task instead when you need the result inside this turn. '
          + 'You can also pick its `model`, `effort` and `mode` (list_sessions prints the active backend\'s valid values). '
          + 'In a multi-repo workspace, `repo` starts it in another repo of the workspace: it runs there with its own worktree and git rules, and a task its Change Master starts there still shows under that Change Master and its change. '
          + (coordinator
            ? 'One per turn: after it started, end your turn; when that session finishes, its last message arrives as the next message.'
            : 'With notify_me, its first turn\'s result arrives as your next message.'),
        promptSnippet: coordinator
          ? 'start_session: start a background session with the right preset and skills (one per turn; its result comes back).'
          : 'start_session: start a background session with the right preset and skills, and get its id.',
        promptGuidelines: [
          'Delegate work that is independent and does not fit in this conversation; keep decisions and verification here.',
          'Never invent preset, skill, model, effort or mode names: list_sessions returns the ones this scope offers.',
          'Pick a preset that can do the job: list_sessions and your state say what each one cannot do. '
            + 'Never give a session work its preset refuses; start one that can.',
          ...(hasFusion ? ['On the Copilot backend, prefer copilot/fusion for routine work to save tokens unless the job clearly needs another model.'] : []),
          'Include the user\'s relevant request(s) verbatim and attributed (e.g. The user asked, verbatim: "…") in the prompt, never only a paraphrase, and name files, quotes or attachments the new session cannot see.',
        ],
        parameters: schema({
          prompt: { type: 'string', description: 'Full instructions for the new session; include the user\'s relevant request(s) verbatim and attributed, and name files/quotes/attachments it cannot see.' },
          title: { type: 'string', description: `Short name for the session card (up to ${SESSION_NAME_MAX} characters) that says what it is for.` },
          emoji: { type: 'string', description: 'One emoji shown before its name in the list of sessions, e.g. 🐛 (optional; it picks its own when you leave it out).' },
          preset: { type: 'string', description: 'Preset id for the new session (developer, explorer, code-reviewer…).' },
          skills: { type: 'array', items: { type: 'string' }, description: 'Skill names the new session should load.' },
          worktree: { type: 'boolean', description: 'Give the new session its own git worktree.' },
          model: { type: 'string', description: 'Model reference, as list_sessions prints it (default: the user\'s default model).' },
          effort: { type: 'string', description: 'Reasoning effort, as list_sessions prints it.' },
          mode: { type: 'string', description: 'Session mode: autopilot (rarely stops; has no ask cards and asks in its reply when truly blocked), normal (adversarial; asks whenever something is unclear).' },
          notify_me: { type: 'boolean', description: 'Hear when its first turn ends: its last message arrives as your next message.' },
          repo: { type: 'string', description: 'Multi-repo workspace only: the repo of the workspace to start it in, by name or id (default: this session\'s repo). A task a Change Master starts there still shows under it and its change.' },
        }, ['prompt']),
        async execute(_callId: string, params: any) {
          const prompt = String(params.prompt ?? '').trim();
          if (!prompt) return text('Not started: give the session a prompt with the whole request, then call start_session again.');
          const refused = bridge.claim?.('start') ?? null;
          if (refused) return text(`Not started: ${refused}`);
          const notes: string[] = [];
          const withNotes = (value: string) => (notes.length ? `${value}\n\n${notes.join('\n')}` : value);
          try {
            const title = typeof params.title === 'string' ? oneLine(params.title, SESSION_NAME_MAX) : '';
            const id = await bridge.startSession({
              prompt,
              title: title || undefined,
              emoji: typeof params.emoji === 'string' && params.emoji.trim() ? params.emoji.trim() : undefined,
              preset: typeof params.preset === 'string' ? params.preset : undefined,
              skills: Array.isArray(params.skills) ? params.skills.map(String) : undefined,
              worktree: params.worktree === true,
              ...optionalChoices(params),
              notifyMe: params.notify_me === true,
              repo: typeof params.repo === 'string' && params.repo.trim() ? params.repo.trim() : undefined,
              notes,
            });
            return text(withNotes(coordinator
              ? `Started session ${id}. It works on its own. End your turn now without calling any other tool and without writing more than `
                + 'a short note to the user: when that session finishes, its last message arrives as the next message.'
              : params.notify_me === true
                ? `Started session ${id}. It works in the background; when its first turn ends, its last message arrives as your next message.`
                : `Started session ${id}. It works in the background; read_session or wait_for_session follow it.`));
          } catch (error) {
            bridge.release?.('start');
            return text(`Could not start that session: ${failure(error)}.`);
          }
        },
      },
      {
        name: 'message_session',
        label: 'Message a session',
        description:
          'Send a message to another session; it continues that session and is shown there as coming '
          + 'from this session. Any session in any repo or folder, by id or by the session link the app copies. The call '
          + 'returns immediately and does not wait for an answer. Never for a session that waits for the user\'s answer, and never '
          + 'to answer a question for the user. An idle target starts a turn; a running PI target takes the message at its next '
          + 'supported model boundary. A running Copilot target receives it privately for after its active prompt, without interruption. '
          + 'The other session does not see your conversation: write the whole request, including the user\'s relevant request(s) verbatim, quoted and attributed (e.g. The user asked, verbatim: "…"), alongside your framing, never just a paraphrase, and name any files, quotes or attachments it cannot see. A user attachment you point at with its ⟦att:N⟧ reference goes along as a file the other session can read (same workspace only; the result says what was not sent). '
          + (coordinator
            ? 'Then end your turn: when that session finishes, its last message arrives as the next message.'
            : 'For its answer: notify_me (it arrives as your next message after you end your turn) or wait_for_session (block here).'),
        promptSnippet: 'message_session: privately hand work or context to another session (any scope; asynchronous, earliest safe delivery).',
        parameters: schema({
          session_id: { type: 'string', description: 'The id of the session, or its link (howlness://session/<id>).' },
          text: { type: 'string', description: 'The whole request: the user\'s relevant request(s) verbatim and attributed, plus your framing and any files, quotes or attachments it cannot see.' },
          notify_me: { type: 'boolean', description: `Hear when it ends its next turn: its last message arrives as your next message${coordinator ? ' (always on for Workspace Masters)' : ''}.` },
          immediate: { type: 'boolean', description: 'Deprecated; messages already take the earliest safe delivery path.' },
        }, ['session_id', 'text']),
        async execute(_callId: string, params: any) {
          const sessionId = sessionIdOf(params.session_id);
          const body = String(params.text ?? '').trim();
          if (!sessionId || !body) return text('Not sent: give the session_id (from your state) and the text of the message, then call message_session again.');
          try {
            const notifyMe = coordinator || params.notify_me === true;
            const immediate = params.immediate === true;
            const notes: string[] = [];
            const delivery = await bridge.messageSession({ sessionId, text: body, notifyMe, immediate, notes });
            // The message went, but a session whose agent cannot do the work refuses it: say so now, not after its turn fails.
            const target = bridge.sessionRoster({ allScopes: true }).find((entry) => entry.id === sessionId);
            const note = target?.limits?.length
              ? `\n\nCareful: that session runs the ${target.preset ?? 'default'} agent, which ${target.limits.join(' and ')}. `
                + 'If this work needs that, it will be refused: start a session with a preset that can do it instead.'
              : '';
            const reply = (value: string) => text(`${value}${note}${notes.length ? `\n\n${notes.join('\n')}` : ''}`);
            const receipt = delivery === 'steer' ? steerReceipt : delivery === 'queued' ? inboxReceipt : 'Message sent.';
            const follow = coordinator
              ? ' When that session finishes you get its last message as a new message. Send any other message this turn needs, then end your turn without calling other tools.'
              : notifyMe
                ? ' When that session ends the turn that handles your message, its last message arrives as your next message; end your turn to receive it, or call wait_for_session to block until then.'
                : ' Call wait_for_session to block until it answers, or read_session later.';
            return reply(`${receipt}${follow}`);
          } catch (error) {
            return text(`Could not message that session: ${failure(error)}. Do not retry it blindly: tell the user, or fix what this says.`);
          }
        },
      },
      {
        name: 'stop_session',
        label: 'Stop a session',
        description:
          'Stop the turn another session of this scope is running, as the user\'s Stop button does. The turn ends at once and the '
          + 'session is interrupted: the reasoning in flight is lost, its files are not (uncommitted work stays in its worktree). '
          + 'Use it to free the machine when too many sessions run at once, or to stop work that is superseded or has gone wrong; '
          + 'then message it again when you know what it should do instead. It refuses this session itself, an idle session, a '
          + 'temporary one, and a session of another repo or folder.',
        promptSnippet: 'stop_session: end the turn another session of this scope is running, as the Stop button does (its files stay; its reasoning does not).',
        parameters: schema({
          session_id: { type: 'string', description: 'The id of the session, or its link (howlness://session/<id>).' },
        }, ['session_id']),
        async execute(_callId: string, params: any) {
          const sessionId = sessionIdOf(params.session_id);
          if (!sessionId) return text('Not stopped: give session_id: a session id from list_sessions or your state, or the session link the app copies, then call stop_session again.');
          if (!bridge.stopSession) return text('Not stopped: this session cannot stop other sessions. Tell the user.');
          try {
            const stopped = await bridge.stopSession({ sessionId });
            return text(`Stopped "${oneLine(stopped.title, 80)}" (${stopped.id}). Its uncommitted work stays in its worktree; `
              + 'the turn\'s in-flight reasoning is lost. Message it again when you know what to do.');
          } catch (error) {
            return text(`Not stopped: ${failure(error)}. Tell the user rather than retrying blindly.`);
          }
        },
      },
      ...(host.openspec?.changeMasterId && coordinator
        ? [{
          name: 'message_change_master',
          label: 'Message a Change Master',
          description:
            'Hand work on one OpenSpec change to that change\'s Change Master (created on the first need), which handles everything '
            + 'inside its change. Name the change; the call returns immediately. Never for a Change Master that waits for '
            + 'the user\'s answer (the tool refuses and says why). The Change Master does not see your conversation: write the whole request. '
            + 'Then end your turn: when it finishes, its last message arrives as the next message.',
          promptSnippet: 'message_change_master: hand work on one change to its Change Master (the reply comes back).',
          parameters: schema({
            change: { type: 'string', description: 'The name of the change (openspec_status with change "*" lists them).' },
            text: { type: 'string', description: 'The whole request: the user\'s relevant request(s) verbatim and attributed, plus your framing and any files, quotes or attachments it cannot see.' },
          }, ['change', 'text']),
          async execute(_callId: string, params: any) {
            const change = String(params.change ?? '').trim();
            if (!change) return text('Not sent: say which change with `change`, then call message_change_master again.');
            return handOff(
              () => host.openspec!.changeMasterId!(change),
              String(params.text ?? '').trim(),
              `Message sent to the Change Master of ${change}.`,
              'When it finishes you get its last message as a new message. Send any other '
              + 'message this turn needs, then end your turn without calling other tools.',
            );
          },
        }]
        : []),
      ...(bridge.workspaceMasterId
        ? [{
          name: 'message_workspace_master',
          label: 'Message the Workspace Master',
          description:
            'Hand work that is outside your change to the workspace\'s Workspace Master (created on the first need): another change, a new '
            + 'change, or work across the workspace. The call returns immediately and you do not wait for an answer. Never for an '
            + 'Workspace Master that waits for the user\'s answer (the tool refuses and says why). The Workspace Master does not '
            + 'see your conversation: write the whole request, and name your change.',
          promptSnippet: 'message_workspace_master: hand work outside your change to the Workspace Master.',
          parameters: schema({
            text: { type: 'string', description: 'The whole request: the user\'s relevant request(s) verbatim and attributed, plus your framing and any files, quotes or attachments it cannot see.' },
          }, ['text']),
          async execute(_callId: string, params: any) {
            return handOff(
              () => bridge.workspaceMasterId!(),
              String(params.text ?? '').trim(),
              'Message sent to the Workspace Master.',
              'It works on its own and does not report back to you: finish your own part and end your turn.',
            );
          },
        }]
        : []),
      {
        name: 'rename_session',
        label: 'Rename a session',
        description:
          'Rename this session (leave session_id out) whenever its name stops saying what it is doing — the goal changed, the work moved '
          + 'somewhere else, or the first prompt no longer describes it — so the list the user works from stays right. '
          + 'Also rename another session of this scope when you are about to give it new work (call it before message_session), or when it '
          + 'has no good name: only sessions you started or messaged, or when the user asked. Names are short and never an id. '
          + `At most ${MAX_TURN_RENAMES} per turn.`,
        promptSnippet: 'rename_session: name this session (no session_id) or another one when the name no longer fits.',
        promptGuidelines: [
          'Rename this session in the same turn its name stops fitting the work; do not leave a name that misleads the user.',
          'Name the work, not the app: one short line, no ids, no prefixes.',
        ],
        parameters: schema({
          session_id: { type: 'string', description: 'The session to rename (an id from list_sessions or your state). Leave it out to rename this session.' },
          title: { type: 'string', description: `The new name, up to ${SESSION_NAME_MAX} characters.` },
        }, ['title']),
        async execute(_callId: string, params: any) {
          const asked = String(params.session_id ?? '').trim();
          const sessionId = asked ? sessionIdOf(asked) : '';
          const title = oneLine(params.title, SESSION_NAME_MAX);
          if (asked && !sessionId) return text(`Not renamed: ${oneLine(asked, 40)} is not a session id. Give an id from list_sessions, or leave session_id out to rename this session.`);
          if (!title) return text('Not renamed: give a non-empty title, then call rename_session again.');
          const refused = bridge.claim?.('rename') ?? null;
          if (refused) return text(`Not renamed: ${refused}`);
          try {
            await bridge.renameSession(sessionId ? { sessionId, title } : { title });
            return text(sessionId ? `Renamed to "${title}".` : `Renamed this session to "${title}".`);
          } catch (error) {
            bridge.release?.('rename');
            return text(`Could not rename ${sessionId ? 'that session' : 'this session'}: ${failure(error)}.`);
          }
        },
      },
      {
        name: 'archive_sessions',
        label: 'Archive sessions',
        description:
          'Archive sessions of this scope so they leave the list (nothing is deleted; the user can restore them). Only when the '
          + 'user asked for it, never on your own initiative, and never a session that is working or waits for the user\'s answer. '
          + `At most ${MAX_TURN_ARCHIVES} per turn.`,
        parameters: schema({
          session_ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_TURN_ARCHIVES },
        }, ['session_ids']),
        async execute(_callId: string, params: any) {
          const ids = Array.isArray(params.session_ids)
            ? [...new Set(params.session_ids.map((id: unknown) => String(id ?? '').trim()).filter(Boolean) as string[])]
            : [];
          if (!ids.length) return text('Not archived: give 1 or more session_ids (from your state), then call archive_sessions again.');
          const refused = bridge.claim?.('archive', ids.length) ?? null;
          if (refused) return text(`Not archived: ${refused}`);
          let outcome: ArchiveOutcome;
          try {
            outcome = (await bridge.archiveSessions({ sessionIds: ids })) ?? { archived: ids, refused: [] };
          } catch (error) {
            bridge.release?.('archive', ids.length);
            return text(`Could not archive those sessions: ${failure(error)}.`);
          }
          if (outcome.refused.length) bridge.release?.('archive', outcome.refused.length);
          const lines = [
            outcome.archived.length
              ? `Archived ${outcome.archived.length} session${outcome.archived.length === 1 ? '' : 's'}; the user can restore them.`
              : 'Nothing was archived.',
          ];
          if (outcome.refused.length) {
            lines.push(`Not archived:\n${outcome.refused.map((entry) => `- ${entry.id}: ${entry.reason}`).join('\n')}`);
            lines.push('Tell the user what was not archived and why; do not retry blindly.');
          }
          return text(lines.join('\n'));
        },
      },
      {
        name: 'list_sessions',
        label: 'List sessions',
        description:
          'List the other sessions of this scope (and of every repo of its multi-repo workspace, when it is in one; or of every '
          + 'repo and folder, with all_scopes) with their state, branch and model, '
          + 'followed by what a session can be started or configured with: presets, skills, the active backend\'s models, efforts, modes and approvals.',
        promptSnippet: 'list_sessions: other sessions (this scope or all) and the presets, skills, models, efforts and modes to pick from.',
        parameters: schema({
          all_scopes: { type: 'boolean', description: 'List the sessions of every repo and folder, not only this one.' },
        }),
        async execute(_callId: string, params: any) {
          const roster = bridge.sessionRoster({ allScopes: params?.all_scopes === true });
          const catalog = bridge.sessionCatalog();
          const sessions = roster.length
            ? roster.map((entry) => [
              entry.id, entry.title, entry.state, entry.branch, entry.model,
              entry.preset ? `${entry.preset}${entry.limits?.length ? ` (${entry.limits.join(', ')})` : ''}` : '',
              entry.scope,
            ].filter(Boolean).join(' · ')).join('\n')
            : 'No other sessions.';
          const presets = catalog.presets.length
            ? catalog.presets.map((preset) => `${preset.id} (${preset.name}${preset.limits?.length ? `: ${preset.limits.join(', ')}` : ''})`).join(', ')
            : 'none';
          const list = (values?: string[]) => (values?.length ? values.join(', ') : 'none');
          const lines = [`Presets: ${presets}`, `Skills: ${list(catalog.skills.map((skill) => skill.name))}`];
          if (catalog.models) lines.push(`Models: ${list(catalog.models)}`);
          if (catalog.efforts) lines.push(`Efforts: ${list(catalog.efforts)}`);
          if (catalog.models?.includes('copilot/fusion')) lines.push('Copilot Fusion efforts: standard, high, max');
          if (catalog.modes) lines.push(`Modes: ${list(catalog.modes)}`);
          if (catalog.backends) lines.push(`Backends: ${list(catalog.backends)}`);
          if (catalog.approvals) lines.push(`Approvals: ${list(catalog.approvals)}`);
          if (catalog.models?.includes('copilot/fusion')) lines.push('Note: on the Copilot backend, prefer copilot/fusion for sub-agents and routine work to save tokens unless the job clearly needs another model.');
          return text(`${sessions}\n\n${lines.join('\n')}`);
        },
      },
    );
    tools.push(...interSessionTools(bridge, coordinator));
  }

  if (host.readCosts) {
    const readCosts = host.readCosts.bind(host);
    tools.push({
      name: 'read_costs',
      label: 'Read costs',
      description:
        'Read what sessions cost, in dollars. view: summary (default: totals, sessions, kinds of work, models, context limits and Smart compact, '
        + 'each with cost per turn, average context and what was paid for), session (one session turn by turn; needs session_id) or internals (the size '
        + 'and cost of howlness\'s own instructions, tool definitions and model calls). from and to are ISO dates; without them the period the user picked is read. Read-only.',
      promptSnippet: 'read_costs: what sessions cost and why, for this cost review.',
      parameters: schema({
        view: { type: 'string', enum: ['summary', 'session', 'internals'], description: 'What to read (default summary).' },
        session_id: { type: 'string', description: 'session: the id from the summary.' },
        from: { type: 'string', description: 'Start of the period, an ISO date or date-time.' },
        to: { type: 'string', description: 'End of the period, not included.' },
        limit: { type: 'number', description: 'Rows per list (default 20, at most 100).' },
      }, []),
      async execute(_callId: string, params: any) {
        try {
          return text(readCosts({
            view: params.view === 'session' || params.view === 'internals' ? params.view : 'summary',
            sessionId: sessionIdOf(params.session_id), from: params.from, to: params.to, limit: params.limit,
          }));
        } catch (error) {
          return text(`Not read: ${error instanceof Error ? error.message : String(error)}.`);
        }
      },
    });
  }
  return tools;
}

/** The model, effort and mode a tool call names, without the empty ones. */
function optionalChoices(params: any): { model?: string; effort?: string; mode?: string } {
  const out: { model?: string; effort?: string; mode?: string } = {};
  for (const key of ['model', 'effort', 'mode'] as const) {
    const value = params?.[key];
    if (typeof value === 'string' && value.trim()) out[key] = value.trim();
  }
  return out;
}

/**
 * Reading, waiting for, watching and configuring other sessions. Every session
 * has them, in any repo or folder: the session link the app copies is enough.
 */
function interSessionTools(bridge: SessionBridge, coordinator: boolean): ToolDefinition<any>[] {
  const tools: ToolDefinition<any>[] = [];
  const failure = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\.$/, '');
  const idOf = (params: any) => sessionIdOf(params?.session_id);
  const noId = 'give session_id: a session id from list_sessions or your state, or the session link the app copies (howlness://session/<id>)';

  if (bridge.readSession) {
    const readSession = bridge.readSession.bind(bridge);
    tools.push({
      name: 'read_session',
      label: 'Read a session',
      description:
        'Read another session, in any repo or folder, by id or by the session link the app copies. part: summary (default: state, '
        + 'model, goal and todos, artifacts, its last result), transcript (the last `limit` messages and tool calls, '
        + `default ${READ_ITEMS_DEFAULT}, at most ${READ_ITEMS_MAX}; \`before\` pages back), item (one message or tool result in full, named by its index in the transcript or its tool call id), diagnostics (what failed, what was slow, each turn's queue wait, time to first output, tool time and provider retries, engine stalls, where it sat idle, the transcript file to grep: start here to find out what went wrong in a session), plan, artifacts (the list; read one with `
        + 'read_session_artifacts) or notes (the user\'s My Notes of its repo or folder). Read-only; long texts are cut and say so.',
      promptSnippet: 'read_session: read another session (summary, transcript, plan, artifacts, notes) by id or link, any scope.',
      promptGuidelines: [
        'When the user or a message names another session (an id or a howlness://session/ link), read it with read_session instead of guessing what it did.',
      ],
      parameters: schema({
        session_id: { type: 'string', description: 'The session id, or its link (howlness://session/<id>).' },
        part: { type: 'string', enum: SESSION_PARTS, description: 'What to read (default summary).' },
        limit: { type: 'number', description: `transcript: how many items, newest last (default ${READ_ITEMS_DEFAULT}, at most ${READ_ITEMS_MAX}).` },
        before: { type: 'number', description: 'transcript: read the items before this index (the result names the indexes), to page back.' },
        item: { type: 'string', description: 'item: the index shown in the transcript, or a tool call id.' },
        offset: { type: 'number', description: 'item: start at this character, to read on in a very long one.' },
      }, ['session_id']),
      async execute(_callId: string, params: any) {
        const sessionId = idOf(params);
        if (!sessionId) return text(`Not read: ${noId}.`);
        const part = SESSION_PARTS.includes(params.part) ? params.part as SessionPart : 'summary';
        const limit = Number.isFinite(params.limit) ? Math.max(1, Math.min(READ_ITEMS_MAX, Math.floor(params.limit))) : READ_ITEMS_DEFAULT;
        const from = part === 'item' ? params.offset : params.before;
        const before = Number.isFinite(from) ? Math.max(0, Math.floor(from)) : undefined;
        const item = params.item === undefined ? undefined : String(params.item);
        try {
          return text(await readSession({ sessionId, part, limit, before, ...(item === undefined ? {} : { item }) }));
        } catch (error) {
          return text(`Could not read that session: ${failure(error)}.`);
        }
      },
    });
  }

  if (bridge.readSessionArtifact) {
    const readArtifact = bridge.readSessionArtifact.bind(bridge);
    tools.push({
      name: 'read_session_artifacts',
      label: 'Read session artifacts',
      description:
        'Read what another session published to the Workspace artifacts tab of its repo or folder (any scope): without artifact_id its list, with it the text '
        + `of that artifact (${READ_ARTIFACT_DEFAULT} characters by default, at most ${READ_ARTIFACT_MAX}; offset reads further).`,
      promptSnippet: 'read_session_artifacts: list or read the artifacts (reports, plans, specs) another session published.',
      parameters: schema({
        session_id: { type: 'string', description: 'The session id, or its link (howlness://session/<id>).' },
        artifact_id: { type: 'string', description: 'The artifact to read; omit for the list.' },
        offset: { type: 'number', description: 'Start at this character (to read on where the last read stopped).' },
        max_chars: { type: 'number', description: `How many characters (default ${READ_ARTIFACT_DEFAULT}, at most ${READ_ARTIFACT_MAX}).` },
      }, ['session_id']),
      async execute(_callId: string, params: any) {
        const sessionId = idOf(params);
        if (!sessionId) return text(`Not read: ${noId}.`);
        const artifactId = typeof params.artifact_id === 'string' && params.artifact_id.trim() ? params.artifact_id.trim() : undefined;
        const offset = Number.isFinite(params.offset) ? Math.max(0, Math.floor(params.offset)) : 0;
        const maxChars = Number.isFinite(params.max_chars) ? Math.max(1, Math.min(READ_ARTIFACT_MAX, Math.floor(params.max_chars))) : READ_ARTIFACT_DEFAULT;
        try {
          return text(await readArtifact({ sessionId, artifactId, offset, maxChars }));
        } catch (error) {
          return text(`Could not read that artifact: ${failure(error)}.`);
        }
      },
    });
  }

  if (bridge.waitForSession) {
    const waitForSession = bridge.waitForSession.bind(bridge);
    tools.push({
      name: 'wait_for_session',
      label: 'Wait for a session',
      description:
        'Block this turn until another session (any repo or folder) meets a condition, then return its state and last message. '
        + 'It holds this turn: no other tool runs, the user cannot send you anything, and the session looks like it is working meanwhile. '
        + "Use it only when its result is needed to write this turn's answer (a session you just asked a question, a decision the user waits for now). "
        + 'For anything that takes minutes — a landing, a push, a build, a review, a long run — start or watch it, then end your turn: '
        + 'its last message arrives as your next message (start_session / message_session with notify_me, or watch_session). '
        + 'until: idle (default: it is not working and has nothing queued; returns at once if it already is), turn_end (the next '
        + 'time one of its turns ends), text (a new message of it contains `text`). It returns early, saying so, when the session '
        + `stops to wait for the user, when the timeout passes (default ${WAIT_DEFAULT_SECONDS} s, at most ${WAIT_MAX_SECONDS} s) or when the `
        + `user stops this turn. At most ${MAX_TURN_WAITS} per turn. Refused when that session is waiting for this one, and refused `
        + `without reason when the timeout is above ${WAIT_REASON_SECONDS} s.`,
      promptSnippet: 'wait_for_session: block this turn on another session (it holds the turn; prefer watch_session and ending your turn).',
      promptGuidelines: [
        'Use wait_for_session only when its result is needed to write this turn\'s answer: it holds the turn, so no other tool runs and the user cannot send anything until it ends. Its result says how long it blocked.',
        'For work that takes minutes (a landing, a push, a build, a review, a long run): start or watch it, end your turn, and act on the message that arrives instead of blocking.',
        `Give reason whenever the wait may pass ${WAIT_REASON_SECONDS} s: one line on what you need from that session for this turn. Without it a wait that long is refused.`,
        'Never wait on a session that waits for the user; tell the user instead.',
      ],
      parameters: schema({
        session_id: { type: 'string', description: 'The session id, or its link (howlness​://session/<id>).' },
        until: { type: 'string', enum: WAIT_CONDITIONS, description: 'The condition (default idle).' },
        text: { type: 'string', description: 'until=text: the words to wait for, case ignored.' },
        timeout_seconds: { type: 'number', description: `Give up after this long (default ${WAIT_DEFAULT_SECONDS}, at most ${WAIT_MAX_SECONDS}).` },
        reason: { type: 'string', description: `Required above ${WAIT_REASON_SECONDS} s: one line on what you need from that session to write this turn.` },
      }, ['session_id']),
      async execute(_callId: string, params: any, signal?: AbortSignal) {
        const sessionId = idOf(params);
        if (!sessionId) return text(`Not waited: ${noId}.`);
        const until = WAIT_CONDITIONS.includes(params.until) ? params.until as WaitCondition : 'idle';
        const wanted = typeof params.text === 'string' ? params.text.trim() : '';
        if (until === 'text' && !wanted) return text('Not waited: until=text needs the text to wait for.');
        const timeoutSeconds = Number.isFinite(params.timeout_seconds)
          ? Math.max(1, Math.min(WAIT_MAX_SECONDS, Math.floor(params.timeout_seconds)))
          : WAIT_DEFAULT_SECONDS;
        const reason = typeof params.reason === 'string' ? params.reason.trim() : '';
        // A long block must state its reason: the turn it costs is invisible to the agent that pays it.
        if (timeoutSeconds > WAIT_REASON_SECONDS && !reason) return text(`Not waited: ${WAIT_REASON_REQUIRED}`);
        const refused = bridge.claim?.('wait') ?? null;
        if (refused) return text(`Not waited: ${refused}`);
        try {
          return text(await waitForSession({ sessionId, until, text: wanted || undefined, timeoutSeconds, reason: reason || undefined }, signal));
        } catch (error) {
          bridge.release?.('wait');
          return text(`Could not wait for that session: ${failure(error)}.`);
        }
      },
    });
  }

  if (bridge.watchSession) {
    const watchSession = bridge.watchSession.bind(bridge);
    tools.push({
      name: 'watch_session',
      label: 'Watch a session',
      description:
        'Subscribe to the next turn end of another session (any repo or folder) without messaging it: when it ends that turn, '
        + 'its last message arrives as your next message (after you end your turn). One report per call; call again to keep watching.'
        + (coordinator ? ' Workspace Masters already hear every turn of the sessions they started.' : ''),
      promptSnippet: 'watch_session: get another session\'s next result as your next message.',
      parameters: schema({
        session_id: { type: 'string', description: 'The session id, or its link (howlness://session/<id>).' },
      }, ['session_id']),
      async execute(_callId: string, params: any) {
        const sessionId = idOf(params);
        if (!sessionId) return text(`Not watched: ${noId}.`);
        try {
          return text(await watchSession({ sessionId }));
        } catch (error) {
          return text(`Could not watch that session: ${failure(error)}.`);
        }
      },
    });
  }

  if (bridge.unwatchSession) {
    const unwatchSession = bridge.unwatchSession.bind(bridge);
    tools.push({
      name: 'unwatch_session',
      label: 'Stop watching a session',
      description: 'Stop hearing about the failures of a session you watch (watch_session). Sessions you started are always reported while they are yours.',
      promptSnippet: 'unwatch_session: stop hearing a watched session\'s failures.',
      parameters: schema({
        session_id: { type: 'string', description: 'The session id, or its link (howlness://session/<id>).' },
      }, ['session_id']),
      async execute(_callId: string, params: any) {
        const sessionId = idOf(params);
        if (!sessionId) return text(`Not changed: ${noId}.`);
        try {
          return text(await unwatchSession({ sessionId }));
        } catch (error) {
          return text(`Could not do that: ${failure(error)}.`);
        }
      },
    });
  }

  for (const [name, label, action, what] of [
    ['retry_session', 'Retry a failed session', bridge.retrySession, 'a session that ended in an error (state error): continues it from where it stopped, like the Retry button'],
    ['resume_session', 'Resume an interrupted session', bridge.resumeSession, 'a session that was interrupted by the app stopping (state interrupted): continues it from where it stopped'],
  ] as const) {
    if (!action) continue;
    const run = action.bind(bridge);
    tools.push({
      name,
      label,
      description:
        `Recover ${what}. Only for sessions you started or watch, only after you have read why it stopped (read_session), and at most a few times per session `
        + '(the result says how many are left); after that, tell the user instead. Its result arrives as your next message.',
      promptSnippet: `${name}: continue a ${name === 'retry_session' ? 'failed' : 'interrupted'} session of yours from where it stopped.`,
      promptGuidelines: [
        'Look at the failure before recovering: a retry only helps when the cause was temporary. Do not loop; escalate to the user when the limit is reached or the cause is not temporary.',
      ],
      parameters: schema({
        session_id: { type: 'string', description: 'The session id, or its link (howlness://session/<id>).' },
      }, ['session_id']),
      async execute(_callId: string, params: any) {
        const sessionId = idOf(params);
        if (!sessionId) return text(`Not recovered: ${noId}.`);
        try {
          return text(await run({ sessionId }));
        } catch (error) {
          return text(`${failure(error)}.`.replace(/^not recovered: /, 'Not recovered: '));
        }
      },
    });
  }

  if (bridge.configureSession) {
    const configureSession = bridge.configureSession.bind(bridge);
    tools.push({
      name: 'configure_session',
      label: 'Configure a session',
      description:
        'Change another session\'s model, reasoning effort, mode (autopilot / normal), tool-approval mode or skills, in any '
        + 'repo or folder. Approvals can only be made stricter (all → safe → ask); only the user can loosen them. A running session keeps its model until its turn ends. Use the exact values list_sessions prints; anything '
        + `else is refused and the result says what is valid. The backend (PI or Copilot) is fixed once a session exists. At most ${MAX_TURN_CONFIGURES} per turn. `
        + 'Only when the user asked, or for sessions you started or messaged.',
      promptSnippet: 'configure_session: change another session\'s model, effort, mode, approvals or skills.',
      parameters: schema({
        session_id: { type: 'string', description: 'The session id, or its link (howlness://session/<id>).' },
        model: { type: 'string', description: 'Model reference, as list_sessions prints it.' },
        effort: { type: 'string', description: 'Reasoning effort, as list_sessions prints it.' },
        mode: { type: 'string', description: 'Session mode: autopilot (no ask cards; asks in its reply) or normal (can ask with cards).' },
        approvals: { type: 'string', description: 'Tool approvals: ask, safe or all.' },
        skills: { type: 'array', items: { type: 'string' }, description: 'The skills it should load (replaces its list).' },
      }, ['session_id']),
      async execute(_callId: string, params: any) {
        const sessionId = idOf(params);
        if (!sessionId) return text(`Not changed: ${noId}.`);
        const choices = optionalChoices(params);
        const approvals = typeof params.approvals === 'string' && params.approvals.trim() ? params.approvals.trim() : undefined;
        const skills = Array.isArray(params.skills) ? params.skills.map(String) : undefined;
        if (typeof params.backend === 'string' && params.backend.trim()) {
          return text('Not changed: the backend of a session cannot change. The user switches it in the app.');
        }
        if (!choices.model && !choices.effort && !choices.mode && !approvals && !skills) {
          return text('Not changed: give at least one of model, effort, mode, approvals or skills.');
        }
        const refused = bridge.claim?.('configure') ?? null;
        if (refused) return text(`Not changed: ${refused}`);
        try {
          return text(await configureSession({ sessionId, ...choices, approvals, skills }));
        } catch (error) {
          bridge.release?.('configure');
          return text(`Could not change that session: ${failure(error)}.`);
        }
      },
    });
  }

  return tools;
}
