# ADR-0089: A persistent skill is re-injected word for word after every compaction, rollover or fresh thread

- **Status:** Superseded by ADR-0097
- **Date:** 2026-12-29
- **Sources:** user request in the Workspace Master session (2026-12-29: "could we give agents the ability to mark skills as persistent for that session when they read them? if an agent marks a skill as persistent, its contents are not compacted and are re-injected word for word whenever compactions or refreshes happen", "Add the pin_skill tool but also allow howlness users to easily mark skills as "persistent" in the settings (global and workspace) clearly explaining what that means"); ADR-0088; ADR-0071; `apps/engine/src/skills.ts`, `apps/engine/src/sessions.ts`

## Context

A skill a session reads (or a user picks) lives in the conversation like any other text. A compaction summarises it, and
a Smart compact rollover (ADR-0088) or a fresh backend thread drops it: the recap only names the skills that were loaded.
For one-shot skills that is fine. For standing rules (coding conventions, review rules, workflow guardrails) the loss
makes the agent drift after a long session, and the agent has to notice and read the skill again.

## Decision

- **Persistent means:** once a session has read a skill, or pinned it, its full SKILL.md instructions are never lost to
  compaction or rollover. They are re-injected word for word on the next turn.
- **When:** once per compaction (manual, PI, Copilot), Smart compact rollover or fresh backend thread (a new Copilot
  thread, a PI session that starts from a recap). Not on every turn, so prompt caching covers the turns in between.
- **Which skills:** the session's pinned skills (`SessionRecord.pinnedSkills`, set by the agent's `pin_skill` tool), plus
  every skill the session has read (`skillUses`) that is marked persistent in Settings, minus skills the agent unpinned
  (`unpinnedSkills`) and minus the skills already injected on every turn (`record.skills`). The set is computed when it is
  injected, so marking a skill persistent later also covers sessions that already read it.
- **`pin_skill { name, persistent? }`:** default `persistent: true`; `false` unpins it for this session. The name is checked
  against the skills visible to the session's folder and workspace; an unknown or disabled name is a clear error. The
  result carries the skill body and says it will be re-injected word for word. It is a real tool on both backends (PI,
  and the Copilot MCP bridge) and is in the internal-tools allowlist, so it never asks.
- **Settings mean "auto-persist when read", never "always load".** A persistent mark in Settings → Skills (every
  workspace) or in a workspace's Skills does not load the skill into sessions that never read it. The workspace mark
  follows the same on, off, inherit and reset rules as the skill's switch (`persistentSkills` in the workspace's
  capability overrides, `persistentSkills` in `resource-state.json`); a workspace answer wins over the global one.
- **Skills only the Copilot CLI lists** (plugins) are not in howlness's skill list, so they cannot be persistent.

## Why / alternatives considered

- Re-injecting on every turn would keep the text in the prompt always, but it spends tokens on every turn and breaks the
  cacheable prefix. Once per compaction keeps one verbatim copy where the model is about to lose it.
- Force-loading a settings-persistent skill from turn 1 would put rules from unrelated skills in every session. The user's
  ask was that the session reads it first; the mark only changes what happens after.
- Putting the bodies into the recap would let the summariser shorten them. A separate verbatim block cannot be shortened.
- `skills` (always on) already injects its skills every turn; persistent skills would only duplicate them, so they are left out.

## Consequences

- A persistent skill costs its full size once after each compaction or rollover: mark few, short skills.
- A prompt that is cancelled after it was composed loses that one re-injection (the flag is cleared when the prompt is
  built). The next compaction brings it back.
- Changing what "persistent" means (for example to inject on every turn) needs the user's decision.
