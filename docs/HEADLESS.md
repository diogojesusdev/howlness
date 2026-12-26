# Running Howlness headless

Build the image on the Raspberry Pi from the Howlness checkout.

```sh
docker build -f Dockerfile.headless -t howlness-headless:local .
```

Set `OPENROUTER_API_KEY` and/or `DEEPSEEK_API_KEY` in a private environment file outside the checkout. Use a named volume for session history, memory and settings.

```sh
docker run -d --name howlness-headless --restart unless-stopped \
  --env-file "$HOME/howlness-headless/provider.env" \
  -v howlness-headless-data:/data \
  -p 127.0.0.1:8787:8787 howlness-headless:local

tailscale serve --bg 8787
```

Use the HTTPS address printed by Tailscale Serve. Keep this service private to the tailnet. Anyone who can reach the endpoint can read and write shared sessions, so restrict which tailnet devices can access the Pi's HTTPS listener.

In AIssist, open **Settings → Howlness**, enter the HTTPS address and tap **Connect**. Choose an existing session or start an OpenRouter or DeepSeek session. Use text or start Live normally. **Return to phone session** switches back to AIssist's own conversation.

## Connect from Howlness desktop

Open **Settings → Shared server** and enter the same HTTPS address. Once connected, the server's sessions are listed under **Shared server** in the **Workspace** tab's left panel; open one, or start a new one, to work on it. The list and the open conversation update on their own while the window is visible. A shared session opens in the same chat as a local one, with its pickers, queue, cards, session actions and attachments (files are stored on the server). Copy link and backend switching are not offered, and Files, Changes, Terminal and OpenSpec panels are not part of a shared session.

Choose a local folder to let the shared session list and read files there on this PC. Writes and shell commands ask for approval in the desktop app. A shell command runs with your account's permissions. Each device chooses its own folder, and the folder choice lasts until the desktop app restarts.

The shared list and its open chat keep themselves current: there is no Refresh button. A local session's actions offer **Move to shared server…**: its history and attachments move to the server, the local row stays in its workspace marked Shared and opens the remote session, and the remote session is not listed again under Shared server. A shared session's actions offer **Duplicate to local**: a copy is imported on this PC under **No workspace** and the shared session stays as it is. Both actions are hidden while no shared server is connected, and only an idle ordinary session can be moved or copied (not a lead, review, sub-agent, hook run or archived session).

## Tools, questions and approvals

A shared session gets the server's normal server-side tools and capabilities: the same preset tool lists as a local Howlness session, including web search and fetch, file and shell tools in the session's workspace, skills, MCP servers, My Notes, artifacts and orchestration. Child and background sessions started on the server get the same server-side tools without any device tools. Only the initiating client turn can offer device tools. A headless child may request a git worktree like any other session.

Three tools that need a Howlness card are not available in headless sessions: `ask_user`, `ask_user_secret` and `request_capability`. Instructions and mode guidance ask the model to put questions and capability requests in its reply instead. `list_capabilities` still reports what the server has.

Approvals are part of the client protocol. A foreground headless turn pauses on a tool that needs approval and sends `approval.asked` to the connected client; the client answers with `POST /v1/sessions/:id/approval` and gets `allow_once`, `allow_session`, `allow_always` or `deny` applied by the server's normal approval policy. Always-denied patterns, sensitive paths, My Notes writes, disabled tools and preset limits still apply. Child and background sessions started on the server (including delegated `task` and launched sessions) auto-allow approval-needing server tools, because nobody is attached to answer them; this is a deliberate accepted risk. A session a client has driven through the chat API (`/v1/api`) is asked too, in that chat.

## Follow GitHub main automatically

Install the updater and its user timer on the Pi from a checkout containing `scripts/headless`. The timer checks GitHub `main` every 15 minutes. It builds the exact fetched commit and waits for active sessions to finish before switching containers. A candidate has to start successfully with throwaway data before it replaces the live container. The Pi keeps the named data volume and the existing Tailscale address.

```sh
install -d -m 700 "$HOME/howlness-headless" "$HOME/.config/systemd/user"
install -m 700 scripts/headless/update-headless.py "$HOME/howlness-headless/update-headless.py"
install -m 644 scripts/headless/howlness-headless-update.{service,timer} "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user enable --now howlness-headless-update.timer
systemctl --user start howlness-headless-update.service
```

If the user service stops after logout, enable lingering for the Pi account with `sudo loginctl enable-linger "$USER"`. The updater expects `provider.env` under `~/howlness-headless` and uses the `howlness-headless` container name, `howlness-headless-data` volume, and loopback port 8787 from the example. For a different Git remote or branch, use the updater's `--repository` or `--branch` options in the service. View recent update results with `journalctl --user -u howlness-headless-update.service`.

After editing the provider environment file, reload the credentials with `python3 ~/howlness-headless/update-headless.py --reload-credentials` while the service is idle.

## Client API

The versioned API is under `/v1`. A client checks `GET /v1/status` for the protocol and boot ID, then lists sessions, creates an ordinary session, or reads its chat with `/v1/sessions`. To start a turn, post the current boot ID, text, client profile, tool catalog and a random 64-character hexadecimal turn ID to `/v1/sessions/:id/turns`.

The chat-scoped mirror under `/v1/api` includes `GET /v1/api/sessions/:id/export` and `POST /v1/api/sessions/import` for moving or duplicating a session as a bundle of its history, settings and attachment refs. Attachment bytes are uploaded first through the existing attachments route, and the imported session is idle with its history seeded. A Copilot bundle is refused on the shared server.

Poll `POST /v1/turn` with that ID and the last event sequence. Keep the ID private to the initiating client. The turn events include `approval.asked` (with the approval) and `approval.resolved`; answer a waiting approval with `POST /v1/sessions/:id/approval` and `{ approvalId, decision }`. Claim a device call with `POST /v1/turn/claim` and execute only when the server confirms the claim. Post the outcome to `/v1/turn/result`. On network failure, retry the result using the same call ID. A lost claim acknowledgement means the client does not execute the call. A stale boot ID requires reopening the session.
