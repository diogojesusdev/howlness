# openspec-sidebar

Goal: tidy the OpenSpec "Change progress" side bar.

1. Code / environments section: full width (no label column, less indentation), and a Local / Feature env
   segmented toggle (with a health dot and a count, as the MAI Workstation "Local env" panel had) that switches
   which environment's rows, links and env buttons are shown. The choice is remembered per change.
2. Copilot credits leave the stage list: a `Progress | Credits` tab switch in the side bar; Credits holds the total,
   the per-step credits and the per-session breakdown.

Done: checked in the running UI (svelte-check + unit tests for touched files), landed on main.
