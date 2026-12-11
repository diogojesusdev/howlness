# Quiet development launcher

## Goal

Launch the howlness development desktop app from its shortcuts without leaving a terminal window open, while keeping the existing Electron/Vite development loop and making startup failures diagnosable.

## Steps

1. Add a detached Node launcher that starts the existing dev loop with hidden, redirected output and avoids duplicate launches.
2. Update desktop shortcuts and Electron's tray restart action to use the launcher; preserve mock mode and shutdown behavior.
3. Add focused tests and update directly related documentation.

## Done

Desktop shortcuts and tray restarts start the Electron development app without a persistent terminal; the dev loop still shuts down with the app, logs are retained, and startup errors are visible.
