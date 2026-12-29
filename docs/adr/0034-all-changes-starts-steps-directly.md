# ADR-0034: All changes starts next steps directly, one or several at once

- **Status:** Superseded by ADR-0098
- **Date:** 2026-12-22
- **Sources:** the user's request of 2026-12-22: "trigger multiple things at once and then control them", "easily either
  fix it via simple few-click actions or delegate to a session in the change", with the choice of improvements left to the
  session because the user was away ("don't ask me questions"); `docs/OPENSPEC-FLOW.md`

## Context

Every stage button (Next in OpenSpec Overview, the step panels, the next steps under a reply) puts the stage's prompt in
the composer, and the session starts when the user sends it. That is right for one step the user wants to shape. For the
next step of several changes it costs three clicks each, and the screen moves to another session every time.

## Decision

- In the All changes tab, **Start** on a row starts that change's next step at once, with the prompt the engine composes
  and the stage's own settings. The due code checks start the same way. The pencil beside it opens the prompt in the
  composer first, as every other stage button does.
- Ticked rows start together with one **Start N** button.
- Starting from this tab never leaves the session on screen; the row moves to Working.
- The engine's gates are unchanged: a stage that cannot start is refused, the reason is shown, and the others still start.
- With several rows ticked, the tab warns that the changes share one specs folder. It does not block.
- Every other stage button keeps opening the composer.

## Why / alternatives considered

Making all stage buttons start directly was rejected: editing the prompt first is how one step is shaped, and nothing in
the request asked to lose it. A confirmation dialog for several starts was rejected: the button already says how many, and
the ticks are the choice. Blocking changes of different branches was rejected because the user could already start them
side by side by hand (`docs/UX.md`, "A guard warns, it does not block").

## Consequences

- One click in this tab starts a paid agent turn without showing the prompt; its tooltip says so and names the step.
- Changes started together can still disturb each other's branch in the one specs checkout. Giving each change its own
  specs worktree would solve that, and is not decided here.
