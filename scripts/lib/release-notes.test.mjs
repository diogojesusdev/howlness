import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  API_URL, backfillTags, buildBody, buildMessages, capCommits, compareVersions, composeNotes, deepSeekContent, deepSeekError,
  DEFAULT_MODEL, fallbackGroup, fallbackNotes, formatCommit, ghReleaseArgs, MAX_TOKENS, parseNotes, previousRelease, releaseTags, releaseTitle,
  releaseUrl, REPO,
} from './release-notes.mjs';

const commit = (subject, body = '') => ({ sha: 'abc1234', subject, body });

describe('release tags and ranges', () => {
  const tags = ['v0.1.10', 'v0.1.2', 'v0.1.9', 'v0.2.0', 'nightly', 'v0.1.10'];

  it('keeps only vX.Y.Z tags, deduplicated and oldest first', () => {
    assert.deepEqual(releaseTags(tags), ['v0.1.2', 'v0.1.9', 'v0.1.10', 'v0.2.0']);
    assert.equal(compareVersions('v0.1.10', 'v0.1.9') > 0, true);
    assert.equal(compareVersions('0.2.0', 'v0.2.0'), 0);
  });

  it('names the release just before a tag, and nothing for the oldest', () => {
    assert.equal(previousRelease(tags, 'v0.1.10'), 'v0.1.9');
    assert.equal(previousRelease(tags, 'v0.2.0'), 'v0.1.10');
    assert.equal(previousRelease(tags, 'v0.1.2'), null);
  });

  it('lists the tags a backfill covers, bounded by from and to', () => {
    assert.deepEqual(backfillTags(tags), ['v0.1.2', 'v0.1.9', 'v0.1.10', 'v0.2.0']);
    assert.deepEqual(backfillTags(tags, 'v0.1.9', 'v0.2.0'), ['v0.1.9', 'v0.1.10', 'v0.2.0']);
    assert.deepEqual(backfillTags(tags, 'v0.1.3'), ['v0.1.9', 'v0.1.10', 'v0.2.0']);
  });

  it('keeps the newest commits of a long range and says how many were left out', () => {
    const many = Array.from({ length: 10 }, (_, index) => commit(`Change ${index}`));
    const { commits, dropped } = capCommits(many, 4);
    assert.equal(commits.length, 4);
    assert.deepEqual(commits.map((item) => item.subject), ['Change 0', 'Change 1', 'Change 2', 'Change 3']);
    assert.equal(dropped, 6);
    assert.deepEqual(capCommits(many, 20), { commits: many, dropped: 0 });
  });
});

describe('the prompt', () => {
  it('formats a commit with the first lines of its body indented', () => {
    assert.equal(formatCommit(commit('Add filters', 'Line one\n\nLine two\nLine three\nLine four\nLine five')), '- Add filters\n  Line one\n  Line two\n  Line three\n  Line four');
    assert.equal(formatCommit(commit('Fix login')), '- Fix login');
  });

  it('asks DeepSeek for user-facing notes from the commits of the range', () => {
    const messages = buildMessages({ tag: 'v0.1.248', previous: 'v0.1.247', commits: [commit('feat: add x')], diffStat: ' a.ts | 2 +-' });
    assert.equal(messages.length, 2);
    assert.equal(messages[0].role, 'system');
    assert.match(messages[0].content, /release notes of howlness/);
    const prompt = messages[1].content;
    assert.match(prompt, /release notes for howlness v0\.1\.248 \(changes since v0\.1\.247\)/);
    assert.match(prompt, /## What's new/);
    assert.match(prompt, /no "Full Changelog" line/);
    assert.match(prompt, /- feat: add x/);
    assert.match(prompt, /Files changed/);
  });

  it('says when the range is the first release, and when old commits were cut', () => {
    const first = buildMessages({ tag: 'v0.1.1', previous: null, commits: [commit('init')] })[1].content;
    assert.match(first, /the first release/);
    assert.doesNotMatch(first, /Files changed/);
    const cut = buildMessages({ tag: 'v0.1.9', previous: 'v0.1.8', commits: [commit('a')], dropped: 20 })[1].content;
    assert.match(cut, /Commits \(1 newest of 21\)/);
  });

  it('builds the DeepSeek chat completions body: the pinned model, the messages, not streaming', () => {
    const messages = buildMessages({ tag: 'v0.1.9', previous: 'v0.1.8', commits: [commit('a')] });
    const body = buildBody({ model: DEFAULT_MODEL, messages });
    assert.equal(body.model, 'deepseek-flash');
    assert.equal(body.stream, false);
    // A reasoning model spends thousands of tokens thinking before the notes; a small budget left them empty.
    assert.equal(body.max_tokens, 8000);
    assert.equal(MAX_TOKENS, 8000);
    assert.deepEqual(body.messages, messages);
    assert.equal(API_URL, 'https://api.deepseek.com/chat/completions');
  });
});

describe('the model answer', () => {
  it('reads the content of the first choice, and says why a call failed', () => {
    assert.equal(deepSeekContent({ choices: [{ message: { content: '## Fixed\n- One bug' } }] }), '## Fixed\n- One bug');
    assert.equal(deepSeekContent({ choices: [] }), null);
    assert.equal(deepSeekContent({ error: { message: 'bad request' } }), null);
    assert.equal(deepSeekError({ error: { message: 'Authentication Fails' } }, 401), 'Authentication Fails');
    assert.equal(deepSeekError({ message: 'wrong model' }, 400), 'wrong model');
    assert.equal(deepSeekError('nope', 500), 'DeepSeek answered 500');
  });

  it('cleans the notes: no code fence, no Full Changelog line, capped, null when unusable', () => {
    assert.equal(parseNotes('\n```markdown\n## What\'s new\n- A thing\n\n**Full Changelog**: https://example.com\n```\n'), "## What's new\n- A thing");
    assert.equal(parseNotes('## Fixed\n- Bug gone'), '## Fixed\n- Bug gone');
    assert.equal(parseNotes('   '), null);
    assert.equal(parseNotes('{}'), null);
    assert.equal(parseNotes(null), null);
    const long = parseNotes('## Fixed\n' + '- a thing\n'.repeat(4000));
    assert.ok(long.length <= 12002);
    assert.match(long, /…$/);
  });
});

describe('the fallback notes', () => {
  it('puts fixes under Fixed, features under What\'s new and the rest under Improved', () => {
    assert.equal(fallbackGroup('fix: login'), 'Fixed');
    assert.equal(fallbackGroup('fix(api): crash'), 'Fixed');
    assert.equal(fallbackGroup('feat: filters'), "What's new");
    assert.equal(fallbackGroup('Add a toolbar'), "What's new");
    assert.equal(fallbackGroup('refactor: tidy cache'), 'Improved');
    assert.equal(fallbackGroup('Update readme'), 'Improved');
  });

  it('makes grouped markdown from the commits, without a changelog line of its own', () => {
    const notes = fallbackNotes({ tag: 'v0.1.248', commits: [commit('feat: add filters'), commit('fix: login crash'), commit('docs: readme')] });
    assert.match(notes, /## What's new\n- Add filters/);
    assert.match(notes, /## Fixed\n- Login crash/);
    assert.match(notes, /## Improved\n- Readme/);
    assert.doesNotMatch(notes, /Full Changelog/);
  });

  it('covers an empty range', () => {
    assert.match(fallbackNotes({ tag: 'v0.1.2', commits: [] }), /No commit messages/);
  });
});

describe('the final notes', () => {
  it('uses the model answer as it is, ending with the one changelog line', () => {
    const notes = composeNotes({ tag: 'v0.1.248', previous: 'v0.1.247', commits: [commit('feat: x')], ai: "## What's new\n- Filters for every list\n" });
    assert.equal(notes, "## What's new\n- Filters for every list\n\n**Full Changelog**: https://github.com/diogojesusdev/howlness/compare/v0.1.247...v0.1.248");
  });

  it('falls back to the commit list when the model gave nothing usable, with the changelog link once', () => {
    const notes = composeNotes({ tag: 'v0.1.248', previous: 'v0.1.247', commits: [commit('fix: a crash')], ai: '   ' });
    assert.match(notes, /## Fixed\n- A crash/);
    assert.equal(notes.match(/\*\*Full Changelog\*\*/g)?.length, 1);
    assert.ok(notes.endsWith('...v0.1.248'));
  });

  it('links the oldest tag to its release page, once', () => {
    const notes = composeNotes({ tag: 'v0.1.185', previous: null, commits: [commit('feat: first')] });
    assert.equal(notes.match(/\*\*Full Changelog\*\*/g)?.length, 1);
    assert.ok(notes.endsWith('https://github.com/diogojesusdev/howlness/releases/tag/v0.1.185'));
  });
});

describe('publishing with gh', () => {
  it('creates a release against the tag with the notes file, verifies the tag, and edits with force', () => {
    assert.deepEqual(ghReleaseArgs({ tag: 'v0.1.248', notesFile: 'notes.md' }), ['release', 'create', 'v0.1.248', '--repo', REPO, '--title', 'howlness v0.1.248', '--notes-file', 'notes.md', '--verify-tag']);
    assert.deepEqual(ghReleaseArgs({ tag: 'v0.1.248', notesFile: 'notes.md', edit: true }), ['release', 'edit', 'v0.1.248', '--repo', REPO, '--title', 'howlness v0.1.248', '--notes-file', 'notes.md']);
    assert.equal(releaseTitle('v0.1.248'), 'howlness v0.1.248');
  });

  it('reads the release URL from the gh output', () => {
    assert.equal(releaseUrl('https://github.com/diogojesusdev/howlness/releases/tag/v0.1.248\n'), 'https://github.com/diogojesusdev/howlness/releases/tag/v0.1.248');
    assert.equal(releaseUrl('warning: something\n'), null);
  });
});
