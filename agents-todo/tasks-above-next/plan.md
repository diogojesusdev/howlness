# Tasks above Next, env tabs under the Env toolbar

## Goal

In the OpenSpec progress sidebar:

1. The **Tasks** bar (97/97 · 100%) moves up to just above the **Next:** button (under the step rail).
2. The **Local | Feature env** tabs move below the Env toolbar (Runbook, Link services): both act on either
   environment, with different behaviour.

New order: step rail, Tasks, Next, Checks, Env (toolbar, then tabs, then its services), Code, Files.

## Steps

1. `ChangeProgress.svelte`: a `beforeNext` snippet, drawn between the rail and the Next row.
2. `ChangeProgressColumn.svelte`: pass `TaskChecklist` as that snippet; drop it from the bottom.
3. `ChangeRepos.svelte`: draw `EnvBar` first, then the tabs.
4. README, design doc, e2e if a selector moves.

## Done

- The order above in the sidebar; `npm run check` and the OpenSpec env e2e pass.
