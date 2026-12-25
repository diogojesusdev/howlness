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

Open **Settings → Shared server** and enter the same HTTPS address. Once connected, the server's sessions are listed under **Shared server** in the **Workspace** tab's left panel; open one, or start a new one, to work on it. Use **Refresh** there when switching from another device.

Choose a local folder to let the shared session list and read files there on this PC. Writes and shell commands ask for approval in the desktop app. A shell command runs with your account's permissions. Each device chooses its own folder, and the folder choice lasts until the desktop app restarts.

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

Poll `POST /v1/turn` with that ID and the last event sequence. Keep the ID private to the initiating client. Claim a device call with `POST /v1/turn/claim` and execute only when the server confirms the claim. Post the outcome to `/v1/turn/result`. On network failure, retry the result using the same call ID. A lost claim acknowledgement means the client does not execute the call. A stale boot ID requires reopening the session.
