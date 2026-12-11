# OpenSpec progress: group labels on their own line

Goal: in the OpenSpec progress column, the Env and Checks group titles sit on their own line with the content
below and barely indented, like the Code group already does.

Steps:
1. Checks (ChecksStrip.svelte): stack the label above the body instead of a 52px side column.
2. Env (EnvBar.svelte): move the "Env" label out of the button row onto its own line, same style as "Code".

Done when the three groups look alike in the desktop window and svelte-check passes.
