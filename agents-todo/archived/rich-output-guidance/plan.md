# Rich output: tell the models about it, add refs and internal links

## Goal
The UI renders `mai-code|tasks|details|diff|tabs` blocks, but no prompt tells a real model they exist, and there is
no way to point at a file, session or OpenSpec change from a message.

## Steps
1. Engine: a `RICH_GUIDANCE` system-prompt section (all PI sessions and the Copilot greeting) teaching the blocks,
   the new `mai-refs` block and `howlness:` links, and when to use them.
2. Desktop: `howlness:file/<path>[#L10-20]`, `howlness:session/<id>`, `howlness:change/<id>` links in markdown,
   handled by click delegation (`internalLinks.ts`); everything else stays external-only as before.
3. Desktop: `mai-refs` block (one `kind: target | label` per line) rendered as clickable cards.
4. Store: `pendingFile` so a file link opens the Artifacts tab on that file (and line range).
5. Unit tests for the parser and the link parser.

## Done
- A model told the guidance can emit refs/links and the UI opens file, session and change targets.
- `npm run verify` passes.
