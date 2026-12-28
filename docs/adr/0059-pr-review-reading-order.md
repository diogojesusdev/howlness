# ADR-0059: A PR review lists its files as a folder tree in reading order, and the diff follows that order

- **Status:** Accepted
- **Date:** 2026-12-28
- **Sources:** the user's choice of design A from three PR review navigation mockups, "taking inspiration from"
  their own pr-highlight tool, which "attributes review order by looking at the usages and references of each file"
  (2026-12-28); the user's answers on scope in the same conversation; builds on ADR-0027

## Context

The PR card listed changed files as a flat list in GitHub's path order, and the diff followed the same order. On a large
pull request the reviewer could not see which folders the change touched, how far through each one they were, or
where to start reading. The user's pr-highlight tool answers the last question: it reads the imports between the
changed files and puts the files that others build on first.

## Decision

- **Folder tree.** The PR card's file list is a tree. A folder that holds only one folder is merged into it
  (`apps/desktop/src`). Each folder shows how many of its files are viewed. A folder whose files are all viewed folds
  itself, unless the user opened or folded it by hand.
- **Reading layers.** The engine works out a layer (L0, L1, …) for each changed file from the imports between the
  changed files, as pr-highlight does. It reads from the top down: the files that use other changed files come first,
  then the files they use, and data and type declarations last. Files that use each other share a layer. Docs are L0.
  A template, style or test with the same name as a code file sits right after it, in its layer. Tests with no such
  code file go after the last layer. Removed files, code that could not be read and files that are not code have no
  layer and go last.
- **The diff always follows the tree.** Folders and files are ordered by their earliest reading rank, then by path.
  There is no switch back to GitHub's order.
- **Waiting.** The diff waits up to 10 seconds for the order. After that it is shown in path order and the order is
  attached on the next load. A pull request with more than 300 files gets no order.
- **Reading the files.** New files are read from their patch. Other changed code files are read at the head commit
  through batched GraphQL `object(expression: "sha:path")` queries. A batch that fails leaves its files without a layer.
- **Finding the place.** In the diff, the folder of the files below stays pinned above their sticky file header. The
  file list has a "Next unviewed" button.

## Why / alternatives considered

The user picked design A (folder tree) over B (group files by kind, which guesses from file names and also reorders the
diff) and C (a tile map of the whole PR, built for 100+ files). They added pr-highlight's reading order, and chose:

- the diff always follows the reading order rather than offering a switch;
- waiting for the order with a fallback rather than showing path order and reordering later;
- putting companions (templates, styles, tests) beside their code file rather than in their own layers.

## Consequences

- The diff order differs from GitHub's. A reviewer who compares with GitHub's page sees the same files in another
  order.
- Opening a large PR's diff can take up to 10 seconds longer the first time; the order is cached per head commit.
- Languages the engine cannot read imports from get no layers. Adding one is a change to `apps/engine/src/reviewOrder.ts`.
- Going back to path order, or adding a switch for it, needs a new ADR.
