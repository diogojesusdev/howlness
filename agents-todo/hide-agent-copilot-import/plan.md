# Hide agent Copilot import on the Copilot backend

## Goal

On the Copilot backend, Customize > Agents must not offer Import from Copilot: the agents are already read in place. Copilot agents stay visible in their source tab.

## Steps

1. Pass copilotImport={!copilotMode} to the Agents library, as Skills and MCP already do.
2. Cover it in the Copilot source-tab e2e check.

## Done

No Import from Copilot button on any Customize tab with the Copilot backend; the PI backend still shows it.

