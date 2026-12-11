# composer-fixes

Goal: three composer-area fixes.

1. Restore the two-line pickers (label over value, icon, caret) that 6ab9988 flattened into a scrolling strip; keep them in the composer action row. Drop the fixed-position popover hack (no scroll container any more).
2. Copilot + `auto` mode: the model / effort / etc. pickers must show the values actually resolved, not stale ones. Test it.
3. Bigger text: composer input, user prompts in history, a modest bump for agent text, via existing CSS tokens.

Done: verified in the running app with screenshots, verify green, landed.
