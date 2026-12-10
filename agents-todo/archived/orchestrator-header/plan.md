# orchestrator-header

Goal: orchestrator chat header reads [ORCHESTRATOR badge] <change>, with no "Orchestrating <change>" line and no "Orchestrator ·" text prefix or duplicate icon.

Steps: ChatView.svelte shows the badge before a title stripped of "Orchestrator · "; SessionOpenSpec.svelte drops the "Orchestrating x" text.
Done: checked in the UI, landed on main.
