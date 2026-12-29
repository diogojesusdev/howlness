// A stand-in for the gh CLI (HOWLNESS_GH_STUB): answers the calls the Reviews page makes and never touches GitHub.
// The pull request title carries "[slow]" so the mock model streams a long reply that a test can stop.
// The head commit is read from FAKE_GH_HEAD_FILE when it exists, so a test can push "new commits".
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const headFile = process.env.FAKE_GH_HEAD_FILE;
const head = (headFile && fs.existsSync(headFile) ? fs.readFileSync(headFile, 'utf8').trim() : '') || 'a'.repeat(40);
const out = (value) => process.stdout.write(typeof value === 'string' ? value : JSON.stringify(value));
const pr = 'https://h.example/acme/widgets/pull/5';
const endpoint = args.find((arg) => /^repos\//.test(arg)) ?? '';
const number = /\/pulls\/(\d+)/.exec(endpoint)?.[1] ?? '5';
const pendingFile = headFile ? path.join(path.dirname(headFile), `pending-${number}.json`) : null;
const pending = pendingFile && fs.existsSync(pendingFile) ? JSON.parse(fs.readFileSync(pendingFile, 'utf8')) : null;
const savePending = (value) => { if (pendingFile) fs.writeFileSync(pendingFile, JSON.stringify(value)); };
const input = () => JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
// FAKE_GH_ROLLUP_FILE ({ rollup, runs }) gives every pull request that status check rollup, and answers the lookups of the
// workflow runs it names from `runs` (404 for any other), so a test can show a head whose jobs were re-run.
const rolled = process.env.FAKE_GH_ROLLUP_FILE ? JSON.parse(fs.readFileSync(process.env.FAKE_GH_ROLLUP_FILE, 'utf8')) : null;
const runId = /^repos\/[^/]+\/[^/]+\/actions\/runs\/(\d+)$/.exec(endpoint)?.[1];

if (args[0] === '--version') {
  out('gh version 2.0.0 (fake)\n');
} else if (args[0] === 'pr' && args[1] === 'list') {
  // Any branch but a default one has pull request #5 (hosts.prFor never asks for main/master).
  const at = args.indexOf('--head');
  const branch = at >= 0 ? args[at + 1] ?? '' : '';
  out(branch ? [{ number: 5, title: 'Widgets', url: pr, isDraft: false, state: 'OPEN', headRefName: branch, baseRefName: 'main', statusCheckRollup: rolled?.rollup ?? [],
    reviews: [{ author: { login: 'reviewer' }, state: 'APPROVED' }, { author: { login: 'reviewer' }, state: 'COMMENTED' }] }] : []);
} else if (args[0] === 'api' && args[1] === 'graphql') {
  const request = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  if (/resolveReviewThread/.test(request.query ?? '')) {
    out({ data: { resolveReviewThread: { thread: { isResolved: true } } } });
  } else {
    out({ data: graphqlComments() });
  }
} else if (args[0] === 'pr' && args[1] === 'view') {
  out({ number: Number(args[2]), title: 'Widgets [slow]', url: pr, isDraft: false, state: 'OPEN', headRefOid: head,
    author: { login: 'author' }, assignees: [{ login: 'assignee' }], reviews: [{ author: { login: 'reviewer' }, state: 'APPROVED' }], statusCheckRollup: rolled?.rollup ?? [{ name: 'Build', conclusion: 'SUCCESS' }] });
} else if (args[0] === 'pr' && args[1] === 'diff') {
  out('diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n');
} else if (args[0] === 'api' && runId) {
  const run = rolled?.runs?.[runId];
  if (!run) {
    process.stderr.write('gh: Not Found (HTTP 404)\n');
    process.exit(1);
  }
  out(run);
} else if (args[0] === 'api' && args[1] === 'user') {
  out('me\n');
} else if (args[0] === 'api' && args[1] === 'copilot_internal/user') {
  // The Copilot account's monthly quota, as a token-billed business plan answers it; only the host the test signed in to knows it.
  if (process.env.GH_HOST !== 'quota.example') {
    process.stderr.write('gh: Not Found (HTTP 404)\n');
    process.exit(1);
  }
  out({ copilot_plan: 'business', quota_reset_date: '2027-01-01', quota_reset_date_utc: '2027-01-01T00:00:00.000Z',
    quota_snapshots: { chat: { unlimited: true }, premium_interactions: { unlimited: false, overage_permitted: true, percent_remaining: 17.9, token_based_billing: true, credits_used: 164126, remaining: 35885, entitlement: 200000 } } });
} else if (args[0] === 'api' && args.includes('POST')) {
  // The review submit and the replies of the Source control tab are answered; any other write fails loudly.
  if (args.some((arg) => /\/pulls\/\d+\/reviews$/.test(arg))) {
    const payload = input();
    const review = { id: 77, node_id: 'PRR_77', html_url: `${pr}#pullrequestreview-77`, body: payload.body, state: payload.event ? 'COMMENTED' : 'PENDING', user: { login: 'me' },
      comments: (payload.comments ?? []).map((comment, index) => ({ ...comment, id: 901 + index })) };
    if (!payload.event) savePending(review);
    out(review);
  }
  else if (args.some((arg) => /\/pulls\/\d+\/comments$/.test(arg))) out({ id: 321, html_url: `${pr}#discussion_r321` });
  else if (args.some((arg) => /\/issues\/\d+\/comments$/.test(arg))) out({ id: 99, html_url: `${pr}#issuecomment-99` });
  else if (args.some((arg) => /\/pulls\/\d+\/comments\/\d+\/replies$/.test(arg))) out({ id: 99 });
  else {
    process.stderr.write(`fake gh: unexpected write ${args.join(' ')}\n`);
    process.exit(1);
  }
} else if (pending && args.includes('PUT') && /\/reviews\/77$/.test(endpoint)) {
  pending.body = input().body;
  savePending(pending);
  out(pending);
} else if (args.includes('PATCH') && /\/pulls\/comments\/\d+$/.test(endpoint)) {
  // Comments are repository-wide: find the pending review that owns this id.
  const files = fs.readdirSync(path.dirname(headFile)).filter((name) => /^pending-\d+\.json$/.test(name));
  const body = input().body;
  for (const file of files) {
    const location = path.join(path.dirname(headFile), file);
    const review = JSON.parse(fs.readFileSync(location, 'utf8'));
    const comment = review.comments.find((comment) => String(comment.id) === endpoint.split('/').at(-1));
    if (comment) { comment.body = body; fs.writeFileSync(location, JSON.stringify(review)); out(comment); break; }
  }
} else if (/\/reviews\/77\/comments$/.test(endpoint)) {
  out(pending?.comments ?? [{ id: 901, path: 'src/a.ts', line: 2, body: 'Rename b to something clearer', html_url: `${pr}#discussion_r901` }]);
} else if (/\/reviews\/77$/.test(endpoint)) {
  out(pending ?? {});
} else if (/\/pulls\/\d+\/reviews$/.test(endpoint)) {
  out(pending ? [pending] : []);
} else if (args[0] === 'api' && args.some((arg) => /\/pulls\/\d+\/comments$/.test(arg))) {
  out([
    { id: 950, path: 'src/a.ts', line: null, original_line: 2, body: 'Please rename b', user: { login: 'me' }, html_url: `${pr}#discussion_r950` },
    { id: 951, in_reply_to_id: 950, path: 'src/a.ts', line: null, body: 'Renamed in the next commit', user: { login: 'author' }, html_url: `${pr}#discussion_r951` },
  ]);
} else if (args[0] === 'api' && args.some((arg) => /\/compare\//.test(arg))) {
  // What a push did: the first line of src/a.ts was edited.
  out({ files: [{ filename: 'src/a.ts', status: 'modified', patch: '@@ -1,2 +1,2 @@\n-const a = 1;\n+const a = 9;\n const b = 3;' }] });
} else if (args[0] === 'api' && /^users\//.test(args[1] ?? '')) {
  const login = decodeURIComponent(args[1].slice(6));
  if (login === 'profile-fail') {
    process.stderr.write('Profile lookup failed\n');
    process.exit(1);
  }
  const names = {
    'profile-author': process.env.GH_HOST === 'other.example' ? 'Other Alice' : 'Alice Example (alice@example.com)',
    'profile-assignee': 'Sam Example (sam@example.com)',
    'profile-reviewer': 'Riley Example',
    'profile-commenter': 'Taylor Example (taylor@example.com)',
  };
  out(names[login] ?? '');
} else if (args[0] === 'api') {
  out([]);
} else {
  process.stderr.write(`fake gh: unsupported ${args.join(' ')}\n`);
  process.exit(1);
}

/** The review comments of pull request #5 as GraphQL returns them: one open thread, one resolved, one general comment. */
function graphqlComments() {
  const author = (login, bot = false) => ({ login, __typename: bot ? 'Bot' : 'User' });
  return {
    viewer: { login: 'author' },
    repository: {
      pullRequest: {
        number: 5, title: 'Widgets', url: pr, state: 'OPEN', author: { login: 'author' },
        reviewThreads: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [
            {
              id: 'PRRT_open', isResolved: false, isOutdated: false, path: 'src/a.ts', line: 2, originalLine: 2,
              comments: { totalCount: 1, nodes: [
                { id: 'C1', databaseId: 950, url: `${pr}#discussion_r950`, body: 'Please rename b to something clearer', createdAt: '2026-01-01T10:00:00Z', author: author('reviewer'), diffHunk: '@@ -1,2 +1,2 @@\n-const b = 2;\n+const b = 3;' },
              ] },
            },
            {
              id: 'PRRT_done', isResolved: true, isOutdated: false, path: 'src/a.ts', line: 1, originalLine: 1,
              comments: { totalCount: 1, nodes: [
                { id: 'C2', databaseId: 951, url: `${pr}#discussion_r951`, body: 'Nit: semicolon', createdAt: '2026-01-01T09:00:00Z', author: author('reviewer'), diffHunk: '' },
              ] },
            },
          ],
        },
        comments: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [
            { id: 'IC_1', databaseId: 12, url: `${pr}#issuecomment-12`, body: 'Could you add a test for the widget?', createdAt: '2026-01-01T11:00:00Z', author: author('lead') },
          ],
        },
      },
    },
  };
}
