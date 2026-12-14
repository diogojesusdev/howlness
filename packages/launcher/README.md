# howlness (launcher)

Installs, starts and keeps the howlness desktop app up to date. Windows, no admin rights.

```powershell
npx howlness
```

First run installs the app and Electron under `%LOCALAPPDATA%\howlness` (macOS: `~/Library/Application Support/howlness`,
Linux: `~/.local/share/howlness`), adds a Start-menu shortcut (macOS: `~/Applications/howlness.app`, Linux: a desktop
entry) and starts it.
Later runs start the installed version, check the registry in the background (at most every 6 hours) and apply a
downloaded update at the next start.

| Command | |
|---|---|
| `howlness` | install if needed, then start |
| `howlness --copilot-only` | install the edition without the OpenRouter (PI) backend: GitHub Copilot CLI only, smaller; remembered. `--full` goes back |
| `howlness update [--force]` | check for a newer version now |
| `howlness rollback` | go back to the previous version |
| `howlness status` | what is installed and why an update was refused |
| `howlness uninstall [--purge]` | remove the app, shortcut and launcher; `--purge` also removes your sessions |

A new version only becomes active after it installed cleanly and its engine booted in a throwaway folder. If a new
version fails to start twice in a row, the launcher goes back to the previous one and holds the bad version back until a
newer one is published. Environment: `HOWLNESS_CHANNEL` (dist-tag, default `latest`), `HOWLNESS_REGISTRY`,
`ELECTRON_MIRROR` (for the Electron download).

Design: `docs/DISTRIBUTION.md` in the repository. No dependencies, no install scripts.
