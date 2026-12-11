# Guarded landing batches

## Goal

Check compatible queued changes together, without moving main until the exact combined tree passes.

## Steps

1. Stage compatible branches in an isolated checkout without changing their worktrees.
2. Verify the combined tree once and advance main atomically; fall back to individual landings on failure.
3. Test conflicts, failing checks, changing branches, interrupted workers and throughput in isolated repositories.
4. Land only after the experiment demonstrates safe, faster integration.

## Done

Compatible branches share a verified landing, while failures and interruptions cannot lose or silently land work.
