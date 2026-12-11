# Lead cards indent less than sessions

Goal: in the scope rail, the orchestrator card (`.hz-lead` in ScopeRail.svelte) sits further right than the normal
session rows under it. Leads should be indented less than normal sessions.

Steps
1. Reduce `.hz-lead` left margin so the card starts left of the session rows.
2. Check svelte-check; look at the rail.

Done: the orchestrator card's left edge is left of the session rows' edge.
