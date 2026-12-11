# picker-width

Goal: composer pickers (agent, model, effort, context, mode, skills, perm) fill the free width between the attach/secrets
buttons and Send, instead of two rows of content-sized buttons with a gap.

Steps:
1. Make the picker group a flex/grid that grows; model gets proportionally more.
2. Keep two-line icon/label/value look and position; wrap only when the panel is narrow (also with artifacts open).
3. Check at wide and narrow widths in the running app; verify; land.

Done: looks right at both widths, verify green, landed.
