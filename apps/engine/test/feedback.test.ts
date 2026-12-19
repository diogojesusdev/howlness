import { describe, expect, it } from 'vitest';
import { FEEDBACK_REPO } from '@howlness/protocol';
import { checkFeedback, feedbackArgs, feedbackService, issueFromOutput, type FeedbackRunner } from '../src/feedback.js';
import type { ExecResult } from '../src/exec.js';

const ok = (stdout: string): ExecResult => ({ code: 0, stdout, stderr: '' });
const fail = (code: number, stderr: string, stdout = ''): ExecResult => ({ code, stdout, stderr });
const draft = { title: 'Add a shortcut', type: 'enhancement' as const, body: 'It would be nice to have one.' };

describe('checkFeedback', () => {
  it('trims the title and body and keeps the type', () => {
    expect(checkFeedback({ title: '  A bug  ', type: 'bug', body: '\nIt broke.\n' })).toEqual({ title: 'A bug', type: 'bug', body: 'It broke.' });
  });

  it('says what is missing or wrong in the draft', () => {
    expect(() => checkFeedback({ title: ' ', type: 'bug', body: 'x' })).toThrow('Add a title for the issue.');
    expect(() => checkFeedback({ title: 'x'.repeat(201), type: 'bug', body: 'x' })).toThrow('Keep the title to 200 characters at most.');
    expect(() => checkFeedback({ title: 'T', type: 'question', body: 'x' })).toThrow('Choose Bug or Feature suggestion.');
    expect(() => checkFeedback({ title: 'T', type: 'bug', body: '   ' })).toThrow('Describe what happened or what you would like to have.');
    expect(() => checkFeedback({ title: 'T', type: 'bug', body: 'x'.repeat(20001) })).toThrow('Keep the description to 20000 characters at most.');
    expect(() => checkFeedback(null)).toThrow('Add a title for the issue.');
  });
});

describe('the gh call', () => {
  it('creates the issue in howlness\'s repository, the body over stdin and the label from the type', () => {
    expect(feedbackArgs(FEEDBACK_REPO, draft)).toEqual(['issue', 'create', '--repo', 'diogojesusdev/howlness', '--title', 'Add a shortcut', '--body-file', '-', '--label', 'enhancement']);
    expect(feedbackArgs('acme/scratch', { ...draft, type: 'bug' })).toContain('bug');
  });

  it('reads the issue link and number from gh\'s output, and nothing from other text', () => {
    expect(issueFromOutput('Creating issue in diogojesusdev/howlness\nhttps://github.com/diogojesusdev/howlness/issues/42\n', FEEDBACK_REPO))
      .toEqual({ url: 'https://github.com/diogojesusdev/howlness/issues/42', number: 42, repo: 'diogojesusdev/howlness' });
    expect(issueFromOutput('something else', FEEDBACK_REPO)).toBeNull();
  });
});

describe('the feedback service', () => {
  function runner(replies: ExecResult[]): { run: FeedbackRunner; calls: { args: string[]; input?: string }[] } {
    const calls: { args: string[]; input?: string }[] = [];
    const run: FeedbackRunner = async (args, options) => {
      calls.push({ args, input: options?.input });
      return replies.shift() ?? fail(1, 'unexpected call');
    };
    return { run, calls };
  }

  it('is available only when gh answers, and says why it is off', async () => {
    const yes = feedbackService({ run: runner([ok('gh version 2.60.0')]).run });
    await expect(yes.available()).resolves.toEqual({ available: true, reason: null, repo: FEEDBACK_REPO });
    const no = feedbackService({ run: runner([fail(1, 'not found')]).run });
    const off = await no.available();
    expect(off.available).toBe(false);
    expect(off.reason).toMatch(/GitHub CLI/);
    expect(off.repo).toBe(FEEDBACK_REPO);
  });

  it('opens the issue and answers its link', async () => {
    const { run, calls } = runner([ok('gh version 2.60.0'), ok('https://github.com/diogojesusdev/howlness/issues/12\n')]);
    const service = feedbackService({ run, repo: 'acme/scratch' });
    await expect(service.open({ title: ' Add it ', type: 'bug', body: 'Details here.' })).resolves.toEqual({ url: 'https://github.com/diogojesusdev/howlness/issues/12', number: 12, repo: 'diogojesusdev/howlness' });
    expect(calls.map((call) => call.args[0])).toEqual(['--version', 'issue']);
    const create = calls[1];
    expect(create.args).toEqual(['issue', 'create', '--repo', 'acme/scratch', '--title', 'Add it', '--body-file', '-', '--label', 'bug']);
    expect(create.input).toBe('Details here.');
  });

  it('refuses a bad draft before calling gh, and a missing gh before doing anything', async () => {
    const { run, calls } = runner([]);
    const service = feedbackService({ run });
    await expect(service.open({ title: '', type: 'bug', body: 'x' })).rejects.toThrow('Add a title for the issue.');
    expect(calls).toEqual([]);
    const none = feedbackService({ run: runner([fail(1, 'not found')]).run });
    await expect(none.open(draft)).rejects.toThrow(/GitHub CLI \(gh\) is not installed/);
  });

  it('passes on gh\'s first error line with tokens blanked out, and complains on no issue link', async () => {
    const refused = feedbackService({ run: runner([ok('gh version 2'), fail(1, 'HTTP 401: Bad credentials (token ghp_secret123)\nmore')]).run });
    await expect(refused.open(draft)).rejects.toThrow('HTTP 401: Bad credentials (token ***)');
    const silent = feedbackService({ run: runner([ok('gh version 2'), ok('nothing useful')]).run });
    await expect(silent.open(draft)).rejects.toThrow('did not report its link');
  });
});
