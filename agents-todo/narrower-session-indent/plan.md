# Narrower session indent in the rail

## Goal
Sessions listed under a workspace in the scope rail are indented too far, leaving little room for long titles.

## Steps
1. In `ScopeRail.svelte`, reduce `.hz-sess-list` margin-left (15px to 8px) and padding-left (7px to 3px), and `.hz-sess-nested` margin-left (12px to 8px). The guide line stays so the hierarchy remains clear.

## Done
Session rows start about 11px further left (nested ones 4px); titles have more width; `npm run check` passes.
