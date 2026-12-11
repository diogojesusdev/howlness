# Review run reliability and finding readability

## Goal

Prevent PR review runs from being reported as successfully completed when the required findings output is missing, avoid false read-only policy refusals caused by redirection-like text inside shell command bodies, and keep suggested-change code readable in the Findings panel.

## Steps

1. Add focused policy tests and make shell write detection ignore quoted and here-string content while still rejecting actual file writes and redirects.
2. Make review runs fail explicitly when the expected findings output is missing, and preserve the underlying tool refusal reason in the run result where available.
3. Adjust suggested-change code styling to avoid excessive wrapping in the Findings drawer.
4. Run targeted engine tests and desktop checks, then land through the worktree script.

## Done when

- Java generics and similar content inside PowerShell here-strings no longer trigger redirect refusals; real shell redirects remain blocked.
- A run without `findings.json` is visibly incomplete/error, not done with zero findings.
- Suggested-change code remains legible without wrapping deeply-indented lines at the current drawer width.
- Targeted checks pass and the change is landed on `main`.
