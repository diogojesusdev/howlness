import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { BackgroundCommand } from '@howlness/protocol';
import { redactText } from './secrets.js';
import { ensureDir, nowIso } from './store.js';
import { shortId } from './paths.js';

/**
 * Commands an agent runs in the background (ADR-0054): a dev server, a long test run, a build. The agent goes on
 * working, the user follows the output in the side panel, and the session hears when one ends. This file owns the
 * processes and their output; `sessions.ts` decides what the session is told and keeps the list in its metadata.
 */

/** Output kept per command: the end of it, which is what says how it went. */
export const MAX_BACKGROUND_OUTPUT = 256 * 1024;
/** Commands of one session running at the same time. */
export const MAX_BACKGROUND_COMMANDS = 8;
/** Ended commands a session keeps in its list. */
export const MAX_ENDED_COMMANDS = 20;
/** Ended commands that may start a turn of an idle session, before the user has to say something again. */
export const MAX_BACKGROUND_WAKES = 10;

const CHANGE_EVERY_MS = 1000;
const SAVE_EVERY_MS = 5000;

/** Runs a shell command until it exits; aborting the signal kills its whole process tree. */
export type RunShell = (
  command: string,
  cwd: string,
  options: { onData: (chunk: Buffer) => void; signal: AbortSignal },
) => Promise<{ exitCode: number | null }>;

/** Who ended a command: its own agent, the user, or the app (the session went away, or howlness closed). */
export type StoppedBy = 'agent' | 'user' | 'app';

const ANSI = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g;

/** Terminal output as text: no colour codes, and a line a progress bar rewrote is its last version. */
export function plainOutput(raw: string): string {
  return raw.replace(ANSI, '').replace(/\r+\n/g, '\n').split('\n')
    .map((line) => (line.includes('\r') ? line.split('\r').filter((part) => part.trim() !== '').at(-1) ?? '' : line))
    .join('\n');
}

const lastLineOf = (text: string): string => (text.trimEnd().split('\n').at(-1) ?? '').trim().slice(0, 200);

/** The last `lines` lines, saying how many came before them. */
export function outputTail(text: string, lines: number): string {
  const all = text.trimEnd().split('\n');
  if (all.length <= lines) return all.join('\n');
  return `[${all.length - lines} earlier lines not shown]\n${all.slice(-lines).join('\n')}`;
}

export function elapsedText(command: BackgroundCommand, now = Date.now()): string {
  const seconds = Math.max(0, Math.round(((command.endedAt ? Date.parse(command.endedAt) : now) - Date.parse(command.startedAt)) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${seconds % 60}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** How a command stands, in words the agent reads. */
export function commandState(command: BackgroundCommand): string {
  switch (command.state) {
    case 'running': return `running for ${elapsedText(command)}`;
    case 'done': return `finished with exit code 0 after ${elapsedText(command)}`;
    case 'failed': return command.exitCode == null ? `failed to run after ${elapsedText(command)}` : `failed with exit code ${command.exitCode} after ${elapsedText(command)}`;
    case 'stopped': return `was stopped by ${command.stoppedBy === 'user' ? 'the user' : 'you'} after ${elapsedText(command)}`;
    case 'interrupted': return 'was stopped because howlness closed';
  }
}

/** What the session is told when a command ends; it starts like every app notification, so the chat folds it. */
export function endedNotice(command: BackgroundCommand): string {
  return `howlness: the background command "${command.name}" ${commandState(command)}. `
    + `Its output: read_command with id ${command.id}.`;
}

/** Appended to the prompt of a turn a background command started. */
export const BACKGROUND_RULE = '<notification_rule>\nThe message above is an automatic notification about a command you started in the background. '
  + 'The user did not write it. Carry on with whatever was waiting for that command. '
  + 'If it failed or stopped unexpectedly, read its output, and always tell the user what failed and what you did about it. '
  + 'Reply with exactly NO_REPLY and nothing else only when it succeeded and there is nothing left to do or to tell the user.\n</notification_rule>';

interface Run {
  sessionId: string;
  info: BackgroundCommand;
  raw: string;
  decoder: StringDecoder;
  controller: AbortController;
  /** The tool call that started it is still watching: it reports a quick end itself. */
  attended: boolean;
  changeTimer: NodeJS.Timeout | null;
  saveTimer: NodeJS.Timeout | null;
  ended: Promise<void>;
}

export interface BackgroundOptions {
  run: RunShell;
  /** Where the output of each command is kept, so it can be read after a restart. */
  dir: string;
  /** The command's row changed: it started, printed something, or ended. */
  changed: (sessionId: string, command: BackgroundCommand) => void;
  /** It ended, and nobody has told the agent yet. */
  ended: (sessionId: string, command: BackgroundCommand) => void;
}

export class BackgroundCommands {
  #runs = new Map<string, Run>();
  #options: BackgroundOptions;

  constructor(options: BackgroundOptions) {
    this.#options = options;
  }

  running(sessionId: string): number {
    return [...this.#runs.values()].filter((run) => run.sessionId === sessionId).length;
  }

  start(sessionId: string, cwd: string, input: { command: string; name: string }): BackgroundCommand {
    if (this.running(sessionId) >= MAX_BACKGROUND_COMMANDS) {
      throw new Error(`${MAX_BACKGROUND_COMMANDS} background commands are already running. Stop one with stop_command first.`);
    }
    const info: BackgroundCommand = {
      id: shortId('bg'), name: input.name, command: input.command, state: 'running', startedAt: nowIso(), lastLine: '', outputChars: 0,
    };
    const run: Run = {
      sessionId, info, raw: '', decoder: new StringDecoder('utf8'), controller: new AbortController(),
      attended: true, changeTimer: null, saveTimer: null, ended: Promise.resolve(),
    };
    this.#runs.set(info.id, run);
    this.#options.changed(sessionId, info);
    run.ended = this.#follow(run, cwd);
    return info;
  }

  /** Watches a command that was just started: resolves when it ended or after `ms`, whichever is first. */
  async settle(id: string, ms: number, signal?: AbortSignal): Promise<void> {
    const run = this.#runs.get(id);
    if (!run) return;
    let timer: NodeJS.Timeout | undefined;
    const release = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => {
        // The turn is gone and nobody reads the result: an end from here on is told like any other.
        run.attended = false;
        resolve();
      }, { once: true });
    });
    await Promise.race([run.ended, release]);
    clearTimeout(timer);
    run.attended = false;
  }

  /** Everything the command printed that is still kept, with stored secrets masked. */
  output(id: string): string {
    const run = this.#runs.get(id);
    if (run) return this.#text(run);
    try {
      return fs.readFileSync(this.#file(id), 'utf8');
    } catch {
      return '';
    }
  }

  /** Kills a running command; false when it is not running. */
  async stop(id: string, by: StoppedBy): Promise<boolean> {
    const run = this.#runs.get(id);
    if (!run) return false;
    run.info.stoppedBy ??= by;
    run.controller.abort();
    await run.ended;
    return true;
  }

  /** The session's conversation is going away, or it was archived: its commands end without a word. */
  async stopAll(sessionId: string): Promise<void> {
    await Promise.all([...this.#runs.values()].filter((run) => run.sessionId === sessionId).map((run) => this.stop(run.info.id, 'app')));
  }

  forget(ids: string[]): void {
    for (const id of ids) fs.rmSync(this.#file(id), { force: true });
  }

  /** howlness is closing: every command ends, marked interrupted. */
  async close(): Promise<void> {
    await Promise.race([
      Promise.all([...this.#runs.keys()].map((id) => this.stop(id, 'app'))),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
  }

  async #follow(run: Run, cwd: string): Promise<void> {
    // The caller has the id before anything about this command can end.
    await Promise.resolve();
    let exitCode: number | null = null;
    try {
      ({ exitCode } = await this.#options.run(run.info.command, cwd, { signal: run.controller.signal, onData: (chunk) => this.#append(run, chunk) }));
    } catch (error) {
      if (!run.controller.signal.aborted) run.raw += `\n[could not run: ${error instanceof Error ? error.message : String(error)}]\n`;
    }
    if (run.changeTimer) clearTimeout(run.changeTimer);
    if (run.saveTimer) clearTimeout(run.saveTimer);
    const { info } = run;
    info.exitCode = info.stoppedBy ? null : exitCode;
    info.state = info.stoppedBy === 'app' ? 'interrupted' : info.stoppedBy ? 'stopped' : exitCode === 0 ? 'done' : 'failed';
    info.endedAt = nowIso();
    this.#measure(run);
    this.#write(run);
    this.#runs.delete(info.id);
    this.#options.changed(run.sessionId, info);
    // Its own agent stopped it, or is still looking at the call that started it: it knows.
    if (!run.attended && info.stoppedBy !== 'agent' && info.stoppedBy !== 'app') this.#options.ended(run.sessionId, info);
  }

  #append(run: Run, chunk: Buffer): void {
    run.raw += run.decoder.write(chunk);
    // Cut now and then, not on every chunk.
    if (run.raw.length > MAX_BACKGROUND_OUTPUT * 2) run.raw = run.raw.slice(-MAX_BACKGROUND_OUTPUT);
    run.info.outputChars += chunk.length;
    run.changeTimer ??= setTimeout(() => {
      run.changeTimer = null;
      this.#measure(run);
      this.#options.changed(run.sessionId, run.info);
    }, CHANGE_EVERY_MS);
    run.saveTimer ??= setTimeout(() => {
      run.saveTimer = null;
      this.#write(run);
    }, SAVE_EVERY_MS);
  }

  #measure(run: Run): void {
    run.info.lastLine = lastLineOf(redactText(plainOutput(run.raw.slice(-4000))));
  }

  #text(run: Run): string {
    return redactText(plainOutput(run.raw.slice(-MAX_BACKGROUND_OUTPUT)));
  }

  #write(run: Run): void {
    try {
      ensureDir(this.#options.dir);
      fs.writeFileSync(this.#file(run.info.id), this.#text(run));
    } catch (error) {
      console.error(`[background] could not keep the output of ${run.info.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  #file(id: string): string {
    return path.join(this.#options.dir, `${id.replace(/[^\w-]/g, '')}.log`);
  }
}
