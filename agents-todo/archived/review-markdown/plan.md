# review-markdown

## Goal
PR review findings read as clean Markdown: agents write it, the UI renders it, and the comment box fits its text.

## Steps
1. Reviewer/judge prompts and the findings.json shape tell the agent to write `problem`/`fix` as GitHub-flavoured Markdown (inline code, fenced blocks with a language, short paragraphs); the suggested comment stays prose but uses valid Markdown for code.
2. UI: render `problem`, `fix` and the comment preview through `Markdown.svelte`; list preview line uses a Markdown-to-plain-text helper; code blocks and long identifiers scroll/wrap. Plain-text findings saved earlier still look fine.
3. `Textarea` gets an `autosize` option (min 3 lines, max ~40% of viewport / 20 lines, then scrolls); use it for the proposed-comment box.
4. Unit tests: height logic and the plain-text helper.

## Done
Verified in the running dev:fake app with screenshots; landed on `main`.
