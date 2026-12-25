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

## Client API

The versioned API is under `/v1`. A client checks `GET /v1/status` for the protocol and boot ID, then lists sessions, creates an ordinary session, or reads its chat with `/v1/sessions`. To start a turn, post the current boot ID, text, client profile, tool catalog and a random 64-character hexadecimal turn ID to `/v1/sessions/:id/turns`.

Poll `POST /v1/turn` with that ID and the last event sequence. Keep the ID private to the initiating client. Claim a device call with `POST /v1/turn/claim` and execute only when the server confirms the claim. Post the outcome to `/v1/turn/result`. On network failure, retry the result using the same call ID. A lost claim acknowledgement means the client does not execute the call. A stale boot ID requires reopening the session.
