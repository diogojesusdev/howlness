# scm-pr-lookup: PRs missing in the Source control columns

Finding: PRs exist for both repos (equipment-planning-ui #181, equipment-aggregator #146, found with `gh pr list --head`).
The header's #21 is the spec store's own PR. The columns use `TargetRepo.pr`, which is only looked up when the target has a
host/repo; folder scopes have none, so it stayed null.

Fix: when a target has no host/repo, read them from the checkout's `origin` before the PR lookup.
Done: unit/integration test for the target repos pass, landed on main.
