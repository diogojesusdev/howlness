# Show GitHub usernames instead of login codes

## Goal

On GitHub Enterprise hosts a user's `login` can be an internal code (e.g. `qxz2fa9`). Everywhere the UI shows a
GitHub user (PR comments in Source control, the OpenSpec PR line, the Reviews page threads and replies) it should
show the person's name (e.g. `Diogo-Jesus`) when GitHub knows it, and fall back to the login otherwise.

## Steps

1. Protocol: add optional `authorName` to `PrCommentMessage`, `PrCommentItem`, `ReviewThread` and its replies.
   `author` stays the login: matching ("mine", "handled by") and agent prompts keep using it.
2. Engine, GraphQL path (`source-control.ts`): ask for `... on User { name }` and fill `authorName`.
3. Engine, REST path (`github.ts`, `reviews.ts`): resolve names for the logins of a thread list with
   `gh api users/<login>` (cached per host and login, failures ignored) and fill `authorName`.
4. UI: one helper `userLabel(login, name)` (name, else login, else `someone`) used by `PrComments.svelte`,
   `PrLine.svelte` and `ReviewsPage.svelte`.
5. Tests for the engine mapping, the name resolver and the helper.

## Done

- Unit tests and typechecks for the touched apps pass; `land` succeeds.
- A user without a resolvable name still shows their login.
