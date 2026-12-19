# ADR-0018: Worktree-backed `run_approach` executors (best-of-n, parallel-lanes) with apply-as-uncommitted and guard-kept worktrees

- **Status:** Accepted
- **Date:** 2026-12-19
- **Sources:** phase 3 of the orchestration-patterns design (user-requested, 2026-12-19); builds on [`ADR-0015`](0015-orchestration-patterns.md) and [`ADR-0017`](0017-orchestration-run-cards.md); `packages/protocol/src/orchestrationPatterns.ts`; `apps/engine/src/approach-worktrees.ts`; `apps/engine/src/approach-runs.ts`; `apps/engine/src/sessions.ts` (`runApproach`, quiet worktree sub-agents); `apps/desktop/src/lib/components/ApproachRunCard.svelte`; [`docs/UX.md`](../UX.md) §5

## Context

Phase 2 gave three orchestration patterns native executor runs and one live run card with a Stop control (ADR 0017).
ADR 0015 and ADR 0017 recorded the best-of-N and parallel-lanes executors for a later phase: both need isolated
checkouts, a safe way to apply the winning/combined changes back without mixing user edits, and clear guard outcomes
instead of guessing when the check cannot be trusted. Phase 3 builds those two on the same `run_approach` tool and run
card; the non-intrusive policy stays (no approval dialog inside the tool; the skill/catalog say best-of-n is
significant spend and lanes cost per lane and are announced in the approach block).

## Decision

- **Both patterns require a clean git base.** `checkWorktreeBase` refuses early, before a run card exists, unless the
  session working folder is inside a git repository with a commit (`HEAD`) and no uncommitted changes (including
  untracked files). The base commit is recorded on the run (`baseCommit`) and re-checked before any apply; a base
  whose `HEAD` moved or gained changes during the run is a guard, never an auto-apply.
- **Worktrees per attempt/lane.** Every attempt or lane is a quiet developer sub-agent (`preset: developer`) running
  in its own fresh worktree cut at the base commit under the run's own directory (`paths.worktrees()/<scope>/approach/
  <runId>/…`) on a branch `howl/run-<runId>-<id>-<slug>`, with its own `cwd`/`worktree`/`branch` recorded on the
  child session. Participants count against the existing 3-at-once sub-agent cap (4 lanes are allowed; the 4th waits
  for a slot). Their child sessions are quiet like Phase 2's (no sub-agent cards or events) and are removed once their
  worktree is cleaned up.
- **best-of-n** (`attempts` 2–3, default 2; `task` and deterministic `eval` required; optional `model`, `effort`,
  `eval_timeout` seconds 0.1–600, default 120; optional context files):
  - Each attempt's diff against the base is captured before its eval runs, including uncommitted edits, commits made
    in the worktree and untracked files (`git add -A -N` + `git diff --binary <base>`); the eval command runs in the
    worktree, exit 0 passes, non-zero fails, timeout/error is unreliable, and the result records exit code, duration and
    a bounded output excerpt.
  - Exactly one passing attempt, with every participant done and every eval reliable, is the unique winner: its
    patch is applied to the base working tree as **uncommitted changes** (nothing staged or committed), then every
    attempt worktree/branch (winner included) and their child sessions are removed. Losers are discarded only after a
    successful apply.
  - Guards block auto-apply and keep every attempt worktree, branch and child session: tie (2+ passing attempts), no
    passing attempt, a failed participant, an unreliable eval (timeout/error), a dirty/moved base, or an apply
    failure. The run settles with state **`attention`** and `result.apply = { status: 'guarded', code, reason,
    baseCommit }`; the card and tool result show the comparison, eval outcomes, diffs and kept paths/branches.
- **parallel-lanes** (`lanes` 2–4, each with a unique short `name`, a `task`, optional `area` and `files` hints):
  - All lanes run in parallel (limited by the 3 sub-agent cap) from the same clean base commit. The tool cannot know
    intent, so the description/skill say lanes must cover disjoint areas; it detects patch overlap/conflicts.
  - When every lane succeeds, their patches are applied sequentially in a temporary detached integration worktree on
    the base commit (no `--3way` guesswork) to verify they apply cleanly together; the combined diff is then applied
    to the base working tree as uncommitted changes after re-checking the base is unchanged, and every lane
    worktree/branch and child session is removed.
  - Guards keep every lane worktree/branch and child session and apply nothing: a failed lane, a lane conflict
    (`conflict`), a dirty/moved base (`base-changed`) or an apply failure (`apply-failed`). Guarded runs use the same
    `attention` state and apply outcome as best-of-n.
- **Stop** aborts the run's `AbortController`, which aborts participant child sessions and in-flight eval commands;
  the run settles `stopped` with partial diffs/results and keeps every worktree/branch (no auto-discard on stop).
- **Run model and card.** `ApproachParticipant` gained `role: attempt | lane`, `worktree`, `branch`, `eval`, `diff`
  and `winner`; `ApproachRunResult` gained `apply`; `ApproachRunItem` gained `state: attention` and `baseCommit`.
  `ApproachRunCard` renders one row per attempt/lane with model, live state, diff `+`/`−`, eval chip + command +
  output excerpt, Winner badge, and kept worktree/branch paths; the result line shows Applied to base or Not applied
  with the guard, in warning tone for guarded/attention states. Phase 2 patterns keep the same rendering and states.
- **Still later** (from ADR 0015): the native super-team loop composition and prompt/tool-description
  verbatim-instruction work; `verbatim-instructions` and the full loop continue on today's tools.

## Why / alternatives considered

Apply-as-uncommitted mirrors how a session normally leaves work for the user/agent to review and commit; auto-commit
would move the user's branch without asking and interfere with howlness landing rules. Keeping all worktrees on any
guard (instead of applying the passing one or discarding failures) makes a tie, timeout, conflict or moved base
recoverable and visible rather than silently destructive. A temporary integration worktree for lanes checks the
combined result before touching the base and gives a single atomic patch to apply; a plain sequential apply to the
base could leave a half-applied tree on a conflict. `attention` is a distinct state rather than `done` + warning so the
UI, tool text and tests cannot mistake an unapplied guard for success; `failed` stays for runs where the executor
itself could not complete. Worktrees live under the app's existing per-scope worktrees directory so cleanup, branch
naming and user discovery stay predictable; removing child sessions when worktrees are removed keeps the session
store from pointing at vanished folders, while guarded runs keep child sessions so the kept worktrees are readable.
Rejected: allowing an uncommitted base (patches would mix with user edits), auto-picking a winner on ties or eval
timeouts, applying lanes with `--3way` merges, discarding losers on a guard, and adding an approval dialog inside the
tool (the agent already asks through `ask_user` when the choice/spend is the user's).

## Consequences

- Worktree-backed patterns remain unavailable to Copilot sessions (they lack `task`/`run_approach`), as in ADR 0017.
- Lanes cannot prove semantic disjointness; same-file non-overlapping hunks may apply cleanly, overlapping hunks or
  conflicting context guard with `conflict`.
- A guarded or stopped best-of-n/parallel-lanes run leaves worktrees and branches under `paths.worktrees()` until the
  user/agent resolves or removed them; the session card lists the paths/branches.
- `best-of-n` is significant spend (2–3 full attempts plus evals); the skill/catalog still tell agents to ask the user
  before running it. Lanes cost per lane and are stated in the approach block.
- Phase 2 timeline items/patterns keep their existing shapes and rendering; older consumers that switch on run state
  need to handle `attention` if they display state.
