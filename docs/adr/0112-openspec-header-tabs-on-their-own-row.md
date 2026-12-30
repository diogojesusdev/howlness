# ADR-0112: An OpenSpec workspace header puts the view tabs on their own row

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** design artifact `art_213264aa06a2` ("OpenSpec header: two proposals", Proposal B chosen by the user,
  2026-12-30); `docs/UX.md` §3; ADR-0082; `apps/desktop/src/lib/components/ScopePage.svelte`

## Context

On an OpenSpec workspace the header carried the workspace name, `openspec` tag, branch picker, active change title and
step, view tabs and folder actions in one row. The fixed parts add up to about 1,800 px; only the change title could
shrink, so at wide panes it was cut short ("RRP report availa…"), while between the 1,360 px OpenSpec `oneRow`
threshold and the ~1,800 px the row needed, the tabs took their compact labels and still wrapped to a second line. Two
proposals were designed and the user picked Proposal B: keep the context on top, give the tabs their own full-width row.

## Decision

On OpenSpec workspaces the header is always at least two rows: the first line carries workspace icon, name, `openspec`
tag, branch picker, active change title with its step, and folder actions; the next line is a full-width view tab row
with full tab labels ("Workspace artifacts") and the active tab's underline on the header's bottom hairline.

`ScopePage.svelte`'s `oneRow` breakpoint (1080 px) applies only to non-OpenSpec workspaces, which keep today's header
unchanged. The `More` menu, icon-only tabs at ≤620 px, the warning marks and counts on their tabs, and the branch
picker as the only change switch (ADR-0082) stay as they are. `docs/UX.md` §3's one-row header rule carries this as its
one deliberate exception.

## Why / alternatives considered

Proposal B is the smallest change: it drops the OpenSpec one-row case and reuses the narrow layout the app already has
below its one-row threshold, so context stays first and the tabs sit on the header's bottom hairline where they already
are in a narrow pane. At wide widths line 1 frees the tabs' ~690 px, so the branch, change title and step, and any
question or sub-agent chips have room, and the tab row fits down to a ~800 px pane with full labels.

Proposal A (tabs on the top line, branch and change below) would keep the tabs beside the name and save height at mid
widths, but moves branch and change lower and needs new row ordering and breakpoints. Alternatives rejected: cutting
the branch sooner hides what the only change switch selects (ADR-0082); pushing views into `More` earlier hides tabs
that carry warnings and counts and still leaves the title squeezed; icon-only tabs at every width hides the names
people scan for.

## Consequences

At wide widths an OpenSpec header takes one extra row (about 66 px instead of 34 px), spending a row on navigation; at
mid widths where the tabs already wrapped, the height is unchanged and nothing is squeezed. OpenSpec tabs always show
their full labels. Non-OpenSpec workspaces are unchanged. A later change may still give the tabs a conditional
one-row case again, but that would reverse this decision and restore the squeeze the user chose to remove.
