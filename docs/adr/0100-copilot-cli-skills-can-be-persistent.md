# ADR-0100: File-backed Copilot CLI skills (plugin, personal) can be persistent

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** user request in the Workspace Master session ("investigate and if its possible please implement for copilot skills as well or find some workaround"); supersedes the CLI-only sentence of ADR-0097 (and ADR-0089 before it); `apps/engine/src/skills.ts` (`rememberCliSkills`, `cliSkills`, `allSkills`), `apps/engine/src/copilot/cli-resources.ts`

## Context

ADR-0097 says "Skills only the Copilot CLI lists cannot be persistent". It gives no reason. In the code the reason is
mechanical: every step of persistence (the mark, `pin_skill`, recognising a read, restoring the text) looks a skill up in
howlness's own scan, and a plugin skill, which only `copilot skill list` reports, is not in it. On the Copilot backend the
Skills screen therefore showed no pin on plugin rows.

## Decision

- A skill the Copilot CLI lists from a **file** (plugin, personal, project) can be marked persistent, app-wide and per
  workspace, and pinned with `pin_skill`, exactly as ADR-0097 describes. The key is `copilot:<name>`, the same one a
  skill of `~/.copilot/skills` already had.
- The skills come only from the last `copilot skill list --json` the engine read. Nothing in a request names a path: a
  mark or a pin names a skill, which must be in that list. The file must be a `SKILL.md`, must exist, and its own `name`
  must match the CLI's row. The file is read in place and never copied.
- It follows the same switches: off in the CLI, or off in the workspace, means it is not pinned, not restored and not
  injected. A session's `pin_skill persistent:false` still opts out.
- Use is recognised the way it already is: the CLI's `skill` tool called with its name, or a read of its `SKILL.md`. A
  marked skill is never loaded into a session that did not use it.
- The CLI's **built-in** skills (inside the CLI package) stay out: howlness does not own or track those files.

## Why / alternatives considered

- Giving the whole CLI list to the existing lookups would have changed what every picker and session digest shows. A
  separate, narrow lookup (`allSkills`) feeds only the persistence paths.
- Injecting every marked skill up front was rejected: it costs context for skills the task never needed (ADR-0097).
- Copying plugin skills into howlness's library was rejected: it duplicates the instructions and goes stale.

## Consequences

- Persistence of a CLI skill relies on the Copilot agent actually calling the `skill` tool or reading the file. Where a
  Copilot version does neither, the skill is not recognised as used; `pin_skill` still works then.
- Until the CLI's list has been read after an engine start, marks on its skills are kept but the skills are not
  resolvable; the list is read when a Copilot session starts or the skills screen opens.
- A CLI skill with the same name as one howlness scans itself is the one howlness scans.
