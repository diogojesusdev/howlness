# PR review user flow

## Goal
Exercise PR Reviews against PRICE/vehicle-planning-aggregator#42 on bmw.ghe.com and
make the review flow clear, connected, and useful without submitting a real review.

## Steps
1. Inspect the real PR and the current desktop review flow.
2. Show live PR state, checks, people, and existing discussion.
3. Make individual comments readable with code context and local code-opening actions.
4. Support editable comments and a pending review saved on GitHub, with explicit
   separation between saving a draft and submitting a review.
5. Exercise both review modes, add focused regression tests, and inspect the desktop UI.
6. Archive this plan and land through the repository landing queue.

## Done
The real PR can be read and reviewed from the desktop; drafts can be saved to GitHub
without approval or submission; errors are visible; tests cover the changed behavior.
Any unavailable review execution or native verification is reported explicitly.

## Outcome
- Added live PR state, grouped people, complete comment navigation, editable private
  GitHub drafts, and isolated Explorer/VS Code file opening.
- Replaced separate AI buttons with a configurable single/deep review dialog, narrowed
  the sidebar, and fixed long-path wrapping and narrow-window divider placement.
- Verified a real single Copilot review, private draft creation/editing/inline addition,
  external discard recovery, native opening, and a 980px desktop layout.
- The real deep review reached both reviewers and the judge, but Copilot canceled
  sessions without a final result. Missing results now fail explicitly instead of
  appearing as successful empty reviews.
- Canceled reviewers attempted blocked TEMP writes. Prompts now direct all scratch
  output into each reviewer's allowed folder without relaxing read-only policy.
  A subsequent real deep-review retry was blocked by an isolated desktop engine
  startup timeout; a full real deep-review result remains unverified.
- Focused engine and browser tests cover the changed flows. No real review was
  submitted, approved, or merged; private test drafts were discarded.
