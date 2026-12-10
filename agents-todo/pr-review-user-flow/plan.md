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
