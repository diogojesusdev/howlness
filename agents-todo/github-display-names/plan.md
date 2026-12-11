# Show GitHub display names

## Goal
Show human names instead of GitHub handles throughout the app when names are available, without parenthesized email addresses.

## Steps
1. Trace GitHub identity sources and every user-facing presentation.
2. Resolve and cache display names safely, preserving handles for identity and as a fallback.
3. Add focused coverage and verify the desktop experience.

## Done
GitHub users display consistently by clean human name where available, without breaking identity-based operations or failing when profiles cannot be resolved.
