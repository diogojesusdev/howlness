/**
 * Skills that ship with howlness. They are materialized into the data folder
 * so PI can load them like any other skill, but the app treats them as owned by
 * howlness: editing one writes a copy in the user's library, and reverting
 * removes that copy and shows the embedded version again.
 */
export interface BuiltinSkill {
  name: string;
  description: string;
  content: string;
}

export const BUILTIN_SKILLS: BuiltinSkill[] = [
  {
    name: 'howlness-verify',
    description:
      'Verify a change to howlness before claiming it works: run the checks, exercise anything that renders, and report what was not verified. Use when a task changes code in this repository.',
    content: `# Verify a howlness change

Use this before you tell the user a change works. \`AGENTS.md\` is the source of truth; this is the short version.

1. Run \`npm run check\` (engine \`tsc\` + desktop \`svelte-check\`).
2. Run \`npm run test:unit\`.
3. Run \`npm run test:integration\` when the engine or a session flow changed (~90 s; it boots a real engine with the mock provider).
4. Anything that renders is **not verified** until you looked at it in the running app. Use \`ui_open\`, \`ui_snapshot\`, \`ui_act\` and \`ui_assert\`, then read \`ui_logs\` before claiming it works. A unit test says nothing about a button that does nothing.
5. Do not run \`git push\` to \`main\` and do not force-push. Landing goes through \`node scripts/worktree.mjs land <slug>\`.

Close with three lines: what changed, what you ran, and what you did not verify. A half-tested claim costs more than an honest gap.`,
  },
  {
    name: 'howlness-ui-check',
    description:
      'Check a howlness screen in the running app with the ui_* tools, including console errors and failed requests. Use before reporting that a UI change works.',
    content: `# Check a howlness screen

The harness has a browser built in, one context per session. Do not write a throwaway Playwright script and do not ask the user to look.

1. \`ui_open\` with no arguments opens the address of the running app; use \`ui_open({ cdp })\` to attach to the Tauri window.
2. \`ui_snapshot\` reads the page as compact text with refs. Prefer it to a screenshot for finding controls.
3. \`ui_act\` performs one action by ref (click, fill, type, press, select, goto, reload, wait). Re-snapshot after each action.
4. \`ui_assert\` waits for the text, role/name, element or URL that proves the change. This is the definition of "it works"; a timeout means it does not.
5. \`ui_logs\` lists console errors, uncaught page errors, failed requests and 4xx/5xx responses. Read it before you report success.
6. \`ui_screenshot\` attaches what you saw to the chat when it helps the user.

If the change is engine or protocol code, remember the engine must restart before the UI can see it. Rust changes need a full \`npm run tauri dev\` rebuild and cannot be applied from inside the app.`,
  },
  {
    name: 'howlness-land',
    description:
      'Land a finished howlness branch on main through the worktree script. Use when the work is committed, verified and ready to merge.',
    content: `# Land a branch on main

There are no pull requests here. A session merges its own work, and only through the script:

\`\`\`powershell
node scripts/worktree.mjs land <slug>
\`\`\`

It rebases onto current \`main\`, runs \`npm run verify\` on the **rebased** tree, fast-forwards \`main\`, pushes if an origin exists, then removes the worktree and branch. It refuses when the primary checkout is dirty, when the branch conflicts, or when verification fails; in every refusal \`main\` is untouched.

Rules:

- Never \`git push\` to \`main\` directly and never \`--force\`.
- Resolve a conflict in the worktree, then run \`land\` again. Never overwrite the other side.
- If \`verify\` fails after the rebase, fix it or ask. Someone else's change and yours disagree, and that is real information.
- \`--no-verify\` is only for documentation-only branches.
- If the primary checkout has changes you did not make, stop: another session is running. Write your work in your own worktree and leave those files alone.`,
  },
];

export const BUILTIN_SKILL_NAMES = new Set(BUILTIN_SKILLS.map((skill) => skill.name));
