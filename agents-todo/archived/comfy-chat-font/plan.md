# Comfortable chat typography

## Goal

Make prompts, the composer and agent responses more comfortable to read with
Source Sans 3, a warm, open humanist sans-serif that fits the existing dark UI.
Keep Inter for other text fields and the existing monospace for controls and code.

## Steps

1. Inspect the shared typography and chat selectors.
2. Bundle licensed Source Sans 3 variable fonts locally, including real italics.
3. Apply a dedicated reading-font token to chat prose and the prompt composer.
4. Check the rendered chat in the browser and Electron, including code and font
   loading, then land through the worktree queue.

## Done

- Typed prompts and both sides of the conversation use Source Sans 3.
- Code, paths, tool rows and compact UI labels keep their existing typography.
- The font works offline in the packaged desktop app, without an external service.
- The scoped landing checks pass and the change is on main.

## Implementation

Source Sans 3 is bundled with its OFL license and applied through `--chat`.
The composer and queued prompts also use it. Inter, code fonts, compact labels,
font sizes and line spacing are unchanged.

The focused Chrome and Electron chat checks pass. A production build also loads
all four font faces under `app://howlness`; Chromium confirms that response glyphs
come from the bundled Source Sans 3 font. Both desktop previews were inspected.
