# Artifacts tab: no sideways scroll, compact changes, add files to the prompt

## Goal

1. The Artifacts tab's file rail never scrolls sideways and never hides content behind a horizontal slider: long
   paths truncate with an ellipsis and show in full on hover.
2. The "Changed" list is compact and readable: a coloured status letter, the file name, its folder dimmed, one line
   per file, collapsible, and capped in height so a big change set does not push the tree off screen.
3. From the Artifacts tab the user can add a whole file, or the lines they selected in it, to the prompt of the active
   session (the one selected for this repo/folder, the most recently opened). This reuses the existing quote feature
   (`store.quotes`), so the items show in the composer like quotes and go with the next message.

## Steps

- Scope a fix to `.hl-artifacts .hl-split-rail`: a single `minmax(0, 1fr)` column, `overflow-x: hidden`.
- Rewrite the changes card in `Artifacts.svelte`: header button (collapse), rows of status letter + name + dim dir.
- "Add to prompt" button on each tree file row and change row (on hover), and in the open file's header.
- Selecting text in the editor shows "Add lines a–b to prompt"; in the markdown preview the selected text is located
  in the file to get its lines, falling back to the text alone.
- Quote format: ``File `path` `` for a whole file (the agent reads it), ``File `path`, lines a–b:`` plus a fenced
  snippet for lines. A snippet over 4000 chars is sent as the reference only.
- `store.addQuote` takes a length limit (file snippets need more than 600 chars) and reports when the list is full;
  the engine allows 10 quotes and words its heading so it covers files as well as conversation.
- Composer shows file quotes with a file icon and their first line.
- A chip in the Artifacts header shows how many items wait in the prompt and jumps to the session.

## Done when

- `npm run verify` passes.
- In the running app: the rail has no horizontal scrollbar with long changed paths; adding a file and a line range
  shows them in the session's composer and they reach the agent's prompt.
