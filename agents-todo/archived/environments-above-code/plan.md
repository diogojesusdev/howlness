# Env section above Code

## Goal

In the OpenSpec progress sidebar, the Env section (Local | Feature env tabs, Runbook, Start all, Feature env jobs,
services of no repo) moves above the Code section. The user-confirmed order is: steps with **Next:**, Checks, Env,
Code (then Files and the Tasks bar as before). The "Code" label keeps its name.

## Steps

1. `ChangeRepos.svelte` draws, in order: a `top` snippet (the Checks), the Env section (env tabs + `EnvBar`), then
   the Code section (label + repos). The Code label and wrapper move from `ChangeProgressColumn.svelte` into it.
2. `ChangeProgressColumn.svelte` passes `ChecksStrip` as that `top` snippet (archived changes just show the Checks).
3. Update README, the design doc and comments.

## Done

- Sidebar order is Next, Checks, Env, Code, Files, Tasks; `npm run check` and the unit tests pass; the OpenSpec e2e
  specs still pass.
