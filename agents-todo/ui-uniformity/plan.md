# ui-uniformity

Goal: controls line up, the PR chip is legible, markdown tables have a full outline.

Steps
1. `theme/controls.css` (imported last): `--ctl-sm` (24px) and `--ctl-md` (30px); apply to badges, pills, chips, small/tiny buttons, icon buttons, `.btn`.
2. PR chip (`.os-pr-chip`): explicit normal/hover/focus colours with readable contrast.
3. `.md-table` / `.hl-prose table`: outer outline on all sides, including the bottom.

Done: verified in the running UI, landed on main.
