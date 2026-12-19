# ADR-0019: Verbatim hand-off lives in prompts and tool descriptions; the super-team loop is a composition over native executors

- **Status:** Accepted
- **Date:** 2026-12-19
- **Sources:** phase 4 of the orchestration-patterns design (user-requested, 2026-12-19); builds on [`ADR-0015`](0015-orchestration-patterns.md), [`ADR-0017`](0017-orchestration-run-cards.md) and [`ADR-0018`](0018-worktree-orchestration-executors.md); `apps/engine/src/config.ts` (`WORKSPACE_MASTER_PROMPT`, default/developer prompts); `apps/engine/src/pi/tools.ts` (`task`, `start_session`, `message_session`); `apps/engine/src/orchestrationSkill.ts`; `packages/protocol/src/orchestrationPatterns.ts`; `apps/engine/src/sessions.ts` (`copilotMcpTools`)

## Context

ADR 0015 introduced the seven orchestration patterns and recorded the verbatim hand-off as instruction-based, not an
automatic engine injection; ADR 0017 and ADR 0018 built native executors for five patterns and left the super-team loop
as a later phase. Phase 4 finishes the feature: the user decided the verbatim rule stays in prompts, skills and tool
descriptions (not engine injection of the user's last message), and the super-team loop is the agent's composition over
the native executors rather than a new mega-executor. Prompts are read every turn, so additions have to stay tight;
a Workspace Master and a Change Master share `WORKSPACE_MASTER_PROMPT`, and Copilot reaches some delegation tools over
the engine's MCP bridge.

## Decision

- **Verbatim hand-off is instruction-based everywhere delegation is described, not an engine paste.** The rule is the
  same in every place:
  - `WORKSPACE_MASTER_PROMPT` step 3 keeps the self-contained brief requirement (goal, context, files, constraints,
    definition of done, verification/report) and adds: include the relevant user request(s) verbatim, quoted and
    attributed (e.g. `The user asked, verbatim: "…"`), never only a paraphrase — the brief adds context/constraints/
    files/definition of done, the quote preserves the user's exact requirements. Choose the relevant request(s); when a
    lead works from an instruction its parent session gave it, pass that instruction verbatim too; when the user's
    message carried quotes, attachments or file references the worker cannot see, name those files and quotes
    explicitly next to the exact words. The same rule applies to `start_session` briefs and `message_session`/`task`
    messages. Both Workspace Master and Change Master get it through the shared prompt.
  - The `default` and `developer` preset prompts add one tight sentence: when delegating or messaging another session
    with `task`, `start_session` or `message_session`, quote the user's relevant request(s) verbatim and attributed
    alongside the agent's framing (never just a paraphrase) and name files, quotes or attachments the other session
    cannot see. (`explorer` has no delegation instruction and is unchanged.)
  - The `task`, `start_session` and `message_session` tool descriptions (plus their prompt fields/guidelines for
    `task`/`start_session` and `text` for `message_session`) carry the same sentence. The Copilot MCP bridge reuses
    `createCustomTools` descriptions for `start_session` and `message_session` (verified in `copilotMcpTools`), so
    Copilot sessions get the rule too; `task` is not in the Copilot MCP set (Copilot has its own subagents).
  - The catalog's `verbatim-instructions.how` and the generated `orchestration-patterns` skill make the practice final
    and consistent: quote and attribute, keep the brief standing on its own, name unavailable attachments/references,
    pass a parent's instruction verbatim, for lead→worker and worker→sub-agent; never replace requirements with a
    paraphrase.
- **The super-team loop is a composition recipe, not a tool.** The agent announces `super-team-loop` with a
  `howl-approach` block; because it spawns a team and several runs it is the most expensive pattern, so it asks the user
  first (state the plan and cost) per the catalog/skill. It then runs the stages through the existing native
  executors: (1) `council-of-models` on the design question, synthesising the chosen design in this session; (2) build
  with `builder-verifier` (give it a `task` in this session's working tree) or `best-of-n` when a deterministic `eval`
  fits the task (clean git base; unique winner applied uncommitted); (3) `specialist-reviewers` on the result through
  `run_approach`; (4) loop back with a fix round (another `builder-verifier` task or `best-of-n`) and re-verify/re-review
  until the verifier verdict is `APPROVE` and reviewers report no blocking (high-severity) findings, capped by the
  agent's judgement of rounds/cost, and report what remains. The catalog's `super-team-loop.how`, the skill's flow and
  builtin description describe this finished recipe with no "later phase"/"today's tools" leftovers; each stage keeps its
  own native run card, Stop control and guards.

## Why / alternatives considered

An automatic engine injection of the user's last message was rejected by the user: it would paste stale or irrelevant
words into every delegation, duplicate what the worker can already see or repeat, and would not cover a parent session's
instruction or missing attachments. Instruction-based quoting lets the delegating agent choose the relevant request(s),
attribute them beside its own brief, keep the brief self-contained, and carry forward a lead's instruction and any
files/quotes the worker cannot see. A dedicated super-team executor was rejected because the loop is adaptive (which
build stage, how many fix rounds, when reviewers are clean) and would duplicate the executors' run cards, Stop handling,
worktree guards and spend accounting; composing the native `run_approach` stages keeps one contract and lets the agent
ask about the significant cost before spawning the team. Terse prompt wording is deliberate: these prompts are read
every turn.

## Consequences

- Delegation instructions get slightly longer in prompts and tool descriptions; they remain instructions agents must
  follow, not a runtime guarantee.
- Copilot sessions get the verbatim instruction on `start_session`/`message_session` through the MCP tool descriptions;
  `task` is PI-only (Copilot's own subagent tool is outside howlness's description). The Workspace Master and Change
  Master share the prompt, so both leads carry the rule.
- The super-team loop has no separate timeline card/tool; the user sees the stages' individual run cards and Stop
  controls, and the agent owns round/cost limits. No further orchestration-pattern phases remain.
