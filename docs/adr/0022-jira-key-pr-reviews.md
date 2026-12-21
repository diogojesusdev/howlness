# ADR-0022: Find and group PR reviews by Jira key

- **Status:** Accepted
- **Date:** 2026-12-21
- **Sources:** user decisions in conversation (2026-12-21) and the user's request: "allow user to paste e a Jira pbi link or id and howlness should find all related PRs accross configured github remotes and on the UI handle them specially, grouped somehow without major changes. Also perform that visual grouping when their sessions appear on the workspaces tab"; commit `a7e823b` (Jira links from PR review headers); `apps/engine/src/github.ts`, `apps/engine/src/hosts.ts`, `apps/engine/src/reviews.ts`, `apps/desktop/src/lib/reviewJira.ts`

## Context

The PR Reviews tab could add a pull request only by its link or by browsing a repository's open PRs. A Jira PBI
usually has several PRs across repositories and GitHub hosts, and finding them meant pasting each link. Review sessions
were listed flat under a workspace's PR reviews, and review headers already derived Jira keys from a PR's title and
head branch (commit `a7e823b`) to link back to Jira when a Jira site is configured.

## Decision

- **Find by Jira key through GitHub search, on every configured host.** The PR Reviews tab's Add form gets a third
  mode ("Jira PBI") taking a Jira issue link (`/browse/KEY`, `?selectedIssue=KEY`) or a bare key. The engine parses
  the key, and `GitHubHosts.searchJira` searches `search/issues` on every configured GitHub host (settings hosts plus
  hosts `gh` reports) across every repository the signed-in account can read. Only open pull requests, drafts
  included (merged and closed excluded) are kept: titles and bodies by text (`in:title,body`), head branches by GitHub's
  `head:` prefix qualifier (asked for the key and common namespaces `feature/`, `bugfix/`, `fix/`). One host failing
  leaves a note; the other hosts' results still count.
- **Add every found PR and record the searched key.** Each found open PR not already in the review list is added as a
  review; each one already present is kept and gets the searched key recorded on its `Review.jiraKeys`. The route
  `POST /api/reviews/jira` returns the parsed key, the added and already-present reviews and the per-host notes. The
  UI shows one short status line (found/added, already listed, nothing found) and the notes under it.
- **One grouping rule in both lists.** A review's Jira keys are those in its title and head branch (upper-cased) plus
  those recorded by a Jira search. The Reviews page list shows a quiet heading per key with that key's review cards
  under it; the rail's "PR reviews" group (and the "No workspace" section's) shows the same heading per key with that
  key's review sessions under it (looked up by the session's `reviewId`). Keyless reviews and sessions stay listed as
  before, after the groups. A heading links to Jira (`/browse/KEY`) when `jiraBaseUrl` is set in Settings, and is plain
  text otherwise. A review that carries two keys sits under both.
- **Jira is a key and a link, not an API integration.** No Jira issue data is read or written; the feature builds on
  the Jira-key references and links already used by PR review headers, so it does not supersede ADR-0014's product
  scope.

## Why / alternatives considered

The user chose GitHub search on every configured host over resolving the key only in cloned repositories (the only
way to find PRs in repositories the user has not cloned); adding every found PR over picking them one by one; a
heading per key inside the PR reviews group (in the rail and in the Reviews page) over a separate place for grouped
work; and one rule based on title/head branch for every review, including those added by link or browse, over a
separate rule for Jira searches. Open and draft PRs were chosen over all states (merged and closed PRs are history,
not work to review). Recording the searched key on the review is needed because a PR that mentions the key only in its
body or head branch would otherwise not join the pasted key's group.

## Consequences

- Pasting a Jira link and pressing Add makes the issue's open PRs appear grouped under its key in the Reviews page,
  and their review sessions under the same key in the rail.
- PRs added by link or browse group automatically when their title or head branch carries a Jira key; ones found by a
  Jira search also carry the searched key on their stored review record.
- GitHub's `head:` qualifier is a prefix match and cannot wildcard a namespace, so branch-only matches are found for
  the key itself and the common `feature/`, `bugfix/` and `fix/` prefixes; another branch convention needs that list
  extended or the key in the PR title/body.
- Search runs when the user presses Add (no background polling); a PR that closes between the search and being read
  is left out. Changing the grouping rule or the search scope is a new decision.
