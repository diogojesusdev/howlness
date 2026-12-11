# Customize source tabs

## Goal

Give Skills and MCPs the same nested resource-source tabs as Agents in Customize.

## Steps

1. Inspect the Agents source tabs and the Skills and MCP resource groups.
2. Reuse that source-tab layout for Skills and MCPs, preserving resource actions and counts.
3. Check the changed UI and focused tests, archive this plan, and land the work.

## Done

Skills and MCPs show only the selected source group, with source counts and accessible tabs matching Agents. Existing import, refresh, and resource actions still work.

## Result

The Howlness library already had source tabs. Added the missing source tabs to the Copilot CLI view shared by Skills and MCP, including separate remembered selections and the always-on Howlness skills tab. Browser and visible Electron checks cover switching, counts, filtering, skill toggles, and remembered selections.
