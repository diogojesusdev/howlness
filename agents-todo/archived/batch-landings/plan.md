# Faster scoped landings

## Goal

Reduce queue waits without running the unrelated unit suite for every change.

## Steps

1. Measure the landing queue and identify the slowest repeated work.
2. Select engine and desktop unit suites by changed area; keep both for shared and tooling changes.
3. Retry transient Windows test-fixture cleanup failures without hiding persistent errors.
4. Compare the desktop gate against the existing gate.

## Done

The tested gate does less unrelated work and keeps the existing atomic landing and conflict handling.
