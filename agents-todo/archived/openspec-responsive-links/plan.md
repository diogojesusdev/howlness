# Responsive OpenSpec progress and short deployment names

Goal: Keep progress content and actions visible in narrow columns, and use the
same shortened repo names for environment links without changing their identity.

Steps:
1. Share the existing repo-name shortening with environment labels.
2. Allow progress rows, tabs and check controls to shrink or wrap.
3. Test name matching and check rendered layouts at narrow widths.

Done when deployment suffixes remain intact, full names remain in tooltips and
actions, and progress controls do not overflow the column.

Validation: name-matching tests pass; desktop type checks pass. Browser checks
of the real components with mocked responses found no horizontal overflow or
clipped controls at 200, 260, 330 and 560 px. Unlink still sends full service
names. The Electron window was not manually checked.
