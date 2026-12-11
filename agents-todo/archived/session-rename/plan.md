# Session rename

## Goal

Let users rename sessions from the session actions menu in the workspace rail.

## Steps

1. Add a Rename action for non-archived session rows.
2. Provide an inline editor in the row and reuse the existing session rename API.
3. Verify keyboard handling, save/cancel behavior, and relevant UI checks.

## Done when

Users can choose Rename from a session's rail menu, submit a non-empty title, and see the updated title; Escape cancels without changing it.
