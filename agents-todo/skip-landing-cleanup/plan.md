# Keep landed worktrees

## Goal

Avoid Windows cleanup errors by leaving a landed worktree and branch in place.

## Steps

1. Remove automatic teardown from the landing worker while retaining manual removal.
2. Update landing status and documentation, and add focused regression coverage.
3. Archive this plan and land the change.

## Done

Landing completes without attempting worktree cleanup; manual removal remains available.
