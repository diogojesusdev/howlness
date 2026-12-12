# Security Assessment — howlness

**Assessed revision:** source tree at `d7beb1e` (working tree, `main`)
**Method:** read-only static review of the Electron shell, the engine's HTTP/WebSocket API, the agent tool and approval layer, the shared protocol package, the launcher, the UI HTML sinks, and the CI/release pipeline.
**Classification:** internal, no client or customer context. Contains no credentials; any secret observed would be redacted as `[REDACTED]`.

## Summary

| Severity | Count |
|---|---|
| 🔴 Critical | 0 |
| 🟠 High | 0 |
| 🟡 Medium | 1 |
| ⚪ Low | 1 |
| Informational | 5 |

No critical or high-severity vulnerability was found. The security-relevant foundation is sound: the desktop shell is hardened with `contextIsolation`, `sandbox` and no Node integration, the preload bridge is a single narrow typed surface, every IPC handler is origin-checked, the engine binds loopback only and requires a per-launch bearer token on all `/api/*` and WebSocket upgrades, artifact preview links are HMAC-signed, path containment is applied to assets, skills and review checkouts, secrets are encrypted with the OS keystore, and the release path is integrity-conscious.

The one substantive gap is an approval bypass in the Local-environment feature, where a manifest file the agent is entitled to write supplies a shell command string that a single operator click executes through a real shell.

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|---|---|---|---|---|
| 1 | 🟡 MEDIUM | apps/engine/src/features/openspec/localenv.ts | 337, 344, 352, 354 | Command execution from an agent-writable manifest, outside the tool approval model | 8/10 |
| 2 | ⚪ LOW | apps/engine/src/main.ts | 765, 773 | Client-supplied `Content-Type` replayed on attachment download without `nosniff` | 9/10 |
| 3 | ⚪ INFO | apps/engine/package.json | — | `xlsx` resolves to the npm build with known advisories and no fixed release | 8/10 |
| 4 | ⚪ INFO | apps/engine/src/files.ts | 113, 142 | Lexical-only workspace containment does not resolve symlinks | 7/10 |
| 5 | ⚪ INFO | apps/desktop/electron/main.ts | 62, 87 | `HOWLNESS_DEV_URL` / `HOWLNESS_CDP_PORT` are sharp developer-only switches | 9/10 |
| 6 | ⚪ INFO | apps/engine/src/policy.ts, apps/engine/src/pi/permissions.ts | — | Approval gates are documented guardrails, not a sandbox | 9/10 |

---

## Remediation status

| # | Status |
|---|---|
| 1 | Mitigated: the Start/Stop click shows the exact env.json command, and the engine runs it only when the request echoes that same text (409 otherwise). Not done: argv-only commands without a shell, and keeping env.json outside the agent's writable set. |
| 2 | Fixed: attachments are served with `nosniff`; only common image types render inline, everything else is `application/octet-stream` with `content-disposition: attachment`. |
| 3 | Open: `xlsx` still resolves to the npm build; replacing it needs a separate decision. |
| 4 | Fixed: `safeJoin` also checks the real path (symlinks) of the deepest existing ancestor. |
| 5 | Fixed: `HOWLNESS_DEV_URL` and `HOWLNESS_CDP_PORT` are ignored in a released build. |
| 6, 7 | No change: design statements. |

---

## 1. Command execution from an agent-writable manifest

**Severity:** 🟡 Medium · **Confidence:** 8/10 · **Category:** command injection / approval bypass

**Where:** `apps/engine/src/features/openspec/localenv.ts` — manifest read at `readManifest` (~:175), command extracted by `commandOf` (~:65), executed by `spawnDetached` (:337–344) and `runCommand` (:352–354), reached from the start/stop handler (`#startStop`, ~:728).

**What happens:** The Local-environment panel builds its Start action from `env.json`, a manifest that lives inside the change folder the agent is instructed to write to (`envFolder` in `apps/engine/src/features/openspec/runner.ts`). The manifest's `command` field is copied verbatim — only `cwd` is validated with `resolveInside` — and executed with a shell (`spawn(..., { shell: true })` and `exec(command)`). Nothing ties the executed string to anything the operator reviewed, and the agent's own shell-tool approval flow does not apply to this path.

**Exploit chain:**
1. The agent processes untrusted content through a normal action — an issue or pull-request body, a commit message, a repository file, or a repository-provided instructions file. Indirect prompt injection is explicitly in scope for this product's trust model.
2. The injected text directs the agent to write a service entry into `env.json` under the change folder (outside the repositories). That write is inside the agent's assigned task for the feature, so it needs no unusual tool and no approval escalation.
3. The operator opens the Local-environment panel and clicks Start. The payload runs detached, with the user's full privileges and the engine's environment (including configured secrets), and outside every approval prompt the agent's terminal tooling would have raised.

The result is code execution laundered through a UI control the operator believes is a benign start button, which converts the "human approves each command" guardrail into "one click on a file the agent controls".

**Why Medium and not High:** the route is behind the engine token and reachable only from the local UI; there is no remote trigger, and it requires the operator to click. It is not a network-exposed injection.

**Fix:**
- Treat the manifest as untrusted at execution time. Preferred: stop accepting a shell string — express services as `command` plus `args[]` and spawn with `shell: false`, rejecting shell metacharacters during validation.
- Show the resolved command text in the Start confirmation, not just the service name, and flag an entry as "modified since last review" when the manifest hash changes so a fresh write cannot be launched reflexively.
- Optionally keep `env.json` outside the agent's writable set and have the agent propose it through an approval-required tool.

---

## 2. Client-supplied `Content-Type` replayed on attachment download

**Severity:** ⚪ Low · **Confidence:** 9/10 · **Category:** security misconfiguration

**Where:** `apps/engine/src/main.ts:765` (upload stores the request's `content-type`), `:773` (raw download replays it), storing path in `apps/engine/src/attachments.ts` around :38. Contrast `apps/engine/src/repo-artifacts.ts:442–454` (`previewHeaders`), which sets `x-content-type-options: nosniff`, a restrictive CSP for HTML/SVG, and an attachment disposition.

**What happens:** `POST /api/attachments` records the upload's `Content-Type` verbatim; `GET /api/attachments/:id/raw` returns it as the response type with only `cache-control` set — no `nosniff`, no forced download disposition.

**Impact:** a content-type-confusion primitive on a loopback origin. It is Low because the app's own renderer cannot reach it usefully (`APP_CSP` in `apps/desktop/electron/logic.ts` restricts `default-src` to `'self'` and `img-src` is an image context), so the practical attacker is another local web app or dev server that must first learn the random port and the per-launch token. Narrow, second-order, but inconsistent with the artifact route's own standard.

**Fix:** always send `x-content-type-options: nosniff`, force `content-disposition: attachment` (or `inline` only for a small image/PDF allow-list), and derive the served media type from the stored extension rather than the client header.

---

## 3. `xlsx` dependency and known advisories (informational)

`apps/engine/package.json` pins the agent and terminal packages exactly, but `xlsx` resolves to `^0.18.5`, the npm build of which carries published prototype-pollution and ReDoS advisories with no fixed npm release. The library is reachable from attachment and spreadsheet parsing, i.e. attacker- and agent-supplied input. Impact is bounded (prototype pollution inside the parse path plus CPU), but the dependency should be sourced from the vendor's own distribution or replaced.

## 4. Lexical-only workspace containment (informational)

`apps/engine/src/files.ts:113` (`safeJoin`) is purely lexical (`path.resolve` plus prefix check) and the read/write helpers at :142 never call `lstat`/`realpath`. A symlink committed inside a repository redirects an agent file write outside the workspace. Not rated as a vulnerability: the actor who can plant the symlink already has the user's own file permissions, and the agent has ordinary write access there anyway. Still worth a `realpathSync` containment check for consistency with `apps/engine/src/reviews.ts` `openCode`, which already does exactly this.

## 5. Developer-only shell switches (informational)

`apps/desktop/electron/main.ts:62` (`HOWLNESS_DEV_URL`) makes an arbitrary origin a trusted IPC frame, and :87 (`HOWLNESS_CDP_PORT`) opens an unauthenticated remote-debugging port. Both are environment/command-line controlled and therefore excluded by the review policy, but they are sharp enough to warrant explicit "developer only" documentation in user-facing help, and to refuse `HOWLNESS_DEV_URL` in a packaged build.

## 6. Approval gates are guardrails, not a sandbox (informational)

`apps/engine/src/policy.ts` and `apps/engine/src/pi/permissions.ts` state this in code, and `loosensApprovals` correctly prevents an agent from widening its own approvals or reaching auto-approve. This is a design statement rather than a defect — but it is precisely why finding 1 matters: it converts "guardrail with a human in the loop" into a single click on a file the agent controls.

## 7. Project MCP name shadowing (informational, by design)

`apps/engine/src/mcp.ts` trusts `user`-origin servers unconditionally, requires an explicit click plus a SHA-256 config hash match (`isTrusted`) for project-origin servers, and lets a project entry shadow a user entry only by *disabling* it. A cloned repository therefore cannot hijack a trusted server's transport. Recorded so the shadowing behaviour stays a deliberate, documented decision.

---

## Reviewed and judged sound

- **Electron shell:** `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` on both windows; a single narrow `window.howlness` preload surface; every `ipcMain` handler gated by a frame-URL origin check; `open-external` re-validates through `isSafeExternalUrl` (http/https/mailto only); `setWindowOpenHandler` denies and `will-navigate` is blocked or handed to `shell.openExternal` after the same validation.
- **CSP:** `default-src 'self'`, `script-src 'self'` with no `unsafe-inline`/`unsafe-eval`, loopback-only `connect-src`/`img-src`/`frame-src`.
- **`app://` handler:** `decodeURIComponent` → `path.normalize` → `distDir` prefix containment; SPA fallback limited to extension-less paths.
- **Engine API authentication:** binds `127.0.0.1` only; per-launch bearer token enforced on all `/api/*` and on every WebSocket upgrade (`/events`, `/terminals/*`); CORS reflects only loopback origins and is moot behind the token; body limits 2 MB JSON / 40 MB raw. The two tokenless routes self-authenticate: `/preview/artifacts/...` by HMAC with `timingSafeEqual`, `/mcp/:sessionId` by per-session HMAC token plus `hasSession`.
- **External editor launch (`open-target.ts`):** the `cmd.exe /d /s /c` vector with `windowsVerbatimArguments` was attacked specifically and held — the argument vector begins with the executable token rather than a quote, `"` is not a `cmd` metacharacter in that position and is illegal in Windows paths, and destinations are always absolute paths, blocking `__COMPAT_LAYER`/`=C:` style injection. All call sites pass engine-derived absolute paths. Switching to `spawn` without a shell would still be preferable.
- **Other path containment:** `assertAssetName` + `assertInside` for skills and assets with `deleteSkill` re-checking the root; `reviews.ts` `openCode` rejects `.`/`..`, regex-checks the commit SHA, re-validates with `realpathSync`, clones into the OS temp directory; scope addition validates host/repo patterns before any clone; the local-environment link writer touches only git-ignored or env-folder files and protects `env.json`; the check-script runner is folder-confined with an extension allow-list; service log names are sanitized.
- **Attachment identity:** server-generated short IDs, extension from `path.extname`, and an `x-filename` header that cannot traverse.
- **Secrets:** OS-keystore encryption at `0o600`, never written in clear and never returned to the UI; the environment store refuses reserved names (`PATH`, `HOWLNESS_*`, `OPENROUTER_API_KEY`, `PI_*`, `NODE_*`, …); short values are masked below a redaction floor.
- **Frontend HTML sinks:** markdown → escaping renderer → scheme-restricted links → DOMPurify; mermaid at `securityLevel: 'strict'`; every `{@html}` site renders sanitizer output; the artifact iframe uses `sandbox` without `allow-same-origin`.
- **Outbound fetches:** https-only with a host allow-list re-checked on every redirect hop (`redirect: 'manual'`); the dev-server probe and local-environment health check are loopback- and scheme-restricted.
- **`gh` invocation:** `spawn` without a shell, consistent `GH_HOST`/`--hostname`, stripped search qualifiers, token-shaped substrings blanked from error output.
- **Supply chain and release:** `npm ci --ignore-scripts --omit=dev` into a temp directory with manifest version check, `minLauncher` gate and boot check before promotion; CI uses OIDC trusted publishing with no stored token and `permissions: contents: read`.

## Not verified

- End-to-end behaviour of session artifact publish/recover and session file reads under concurrent or adversarial session state — unit level only.
- Runtime behaviour of skills loading and MCP server spawning: the trust and containment logic was verified, not what a trusted-but-malicious MCP server or skill can do once running in-process.
- Whether the published package payload is immutably pinned at publish time, and whether the launcher verifies a cryptographic signature rather than a version string. The install path is integrity-conscious (temp directory, version gate, boot check, rollback), but no signature check was found.
- The full embedded browser feature beyond its navigation and `evaluate` entry points; driving untrusted content through it deserves its own pass.
- Packaging configuration (asar, `extraResources`, code signing) lives outside the source tree and was not assessed.
