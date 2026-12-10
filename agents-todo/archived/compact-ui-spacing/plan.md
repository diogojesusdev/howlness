# Compact UI spacing

## Goal
Reduce wasted vertical space in the workspace header, tabs, OpenSpec sidebar and chat composer without shrinking text or hiding controls.

## Steps
1. Inspect the active theme and layout rules.
2. Tighten vertical padding and gaps using existing selectors.
3. Check the rendered workspace and composer, then run the scoped landing checks.
4. Archive this plan and land the work on main.

## Done
Chat and OpenSpec have more usable height, controls remain accessible, and the change is landed. Report any desktop verification gap explicitly.

## Implementation
Tightened shell and workspace tabs, header gaps, chat and composer padding, and OpenSpec panel spacing. Kept text sizes and controls intact. Narrow windows now keep the composer inside the viewport and give the OpenSpec column the full chat height; the stacked workspace rail scrolls within a smaller height.

## Verification
Built the UI. A focused real-Electron test checks the loaded OpenSpec panel, composer, usable conversation height, bottom spacing, horizontal overflow, multiline input and page errors at 1440x900 and 1100x700. Viewed both screenshots. Existing build warnings remain unchanged.
