# Add repo: accept URLs, suggest repos; add folder in one step

## Goal

The "Repos & folders → Add" form is too strict and too slow.

1. **A pasted repo URL must work.** `https://atc-github.azure.cloud.bmw/PRICE/price-commons` is rejected today:
   `splitRepoInput` (apps/desktop/src/lib/shell.ts) only understands `host/owner/name`. It should accept the forms
   people actually paste: https/http URLs (also `.git`, and web URLs like `/tree/main` or `/pull/5`), `ssh://`,
   scp style `git@host:owner/name.git`, `host/owner/name`, and `owner/name` (first configured host).
2. **The repo input gets a select box** of repos, filtered by what is typed. Source: the signed-in `gh` account on the
   typed host (or every known host when none is typed): the user's recent repos when the box is empty, GitHub search
   when there is text. Keyboard: up/down/enter/escape. Picking an option fills the input.
3. **Adding a folder is one step.** Browse → once a folder is picked, it is added at once. No second click.

## Steps

1. Parser: extend `splitRepoInput`, unit test it (`apps/desktop/src/lib/shell.test.ts`).
2. Engine: `GET /api/repos?q=&host=` backed by `gh` (honours `HOWLNESS_GH_STUB`), cached briefly, failures -> empty list.
   Unit test the gh-output mapping.
3. UI: combobox on the repo input in `ScopeRail.svelte`; Browse adds immediately.
4. `npm run verify`; look at it in the running app (browser dev server and the desktop window).

## Done means

- Pasting the URL above and pressing Add registers the repo `PRICE/price-commons` on host `atc-github.azure.cloud.bmw`.
- Typing narrows a dropdown of repos; arrow keys + Enter pick one.
- Browse → pick a folder → the folder appears in the rail with nothing else asked.
- `npm run verify` is green. Anything not checked in the Electron window is said so.
