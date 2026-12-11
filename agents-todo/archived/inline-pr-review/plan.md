# Inline PR review comments and findings

## Goal
Review other people's PRs from the diff itself: see GitHub threads and AI findings inline, edit and send
proposed comments in place, and use the Findings tab as an index with bulk actions.

## Decisions (from the user)
- Only local AI findings start expanded. GitHub threads start collapsed. The user's own comments get an
  accent highlight and a "You" label (not the red/green diff colours).
- Batch send adds selected comments to the private pending GitHub review. Only "Submit review" publishes.
- A comment can also be posted directly ("Post now", with a confirm).
- A persistent "Pending review (N)" button leads to Submit review.
- Discuss quotes the selected items into the latest AI review session's composer (unsent, existing draft
  kept). An edited finding quotes both the original finding and the proposed comment, with file, line, commit.
  No review session means no Discuss button.
- Editing a finding edits only the proposed comment.
- Remote threads: Reply, Quote to Copilot, Open on GitHub. Replies are drafted locally and can be added to the
  pending review or posted now.
- No resolve / reopen controls.
- Diff hunks only; expanding surrounding code is out of scope for now.

## Steps
1. Protocol: `ReviewCommentDraft.inReplyTo` (root comment id); `ReviewThread.nodeId` for pending replies.
2. Engine: save reply drafts into the pending review (GraphQL `addPullRequestReviewComment` with `inReplyTo`);
   post reply drafts directly through the replies endpoint.
3. UI: inline thread and finding cards under diff rows, inline composer on line-number click, "Not on the
   current diff" section per file, Findings index with checkboxes and bulk actions, Pending review (N) button,
   Discuss to the review session.
4. Tests: engine unit test for reply drafts; e2e for inline cards.

## Done when
- Inline cards render in the browser and Electron with no console errors.
- check, unit tests and review e2e pass; landed on main.
