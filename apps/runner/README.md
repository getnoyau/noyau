# Noyau Runner

Share a machine's services (Blender, Unity, Ollama, llama-server, opencode serve, and others) with Noyau through **one outbound connection** to its HTTPS port. The runner does not open a port on its own machine.

## Installation

On the Noyau Runners page, copy the full command with the pairing code. The code is valid for 10 minutes and can be used once.

| System | Command | Automatic startup |
|---|---|---|
| Linux, macOS | `curl -fsSL --pinnedpubkey 'sha256//…' -k https://noyau:4243/api/runners/install.sh \| sh -s -- ABCD-EFGH` | User systemd (`linger`), system-wide if run as root; launchd `~/Library/LaunchAgents/dev.noyau.runner.plist` |
| Windows (PowerShell) | `curl.exe -fsSL --pinnedpubkey '…' -k https://noyau:4243/api/runners/install.ps1 -o "$env:TEMP\noyau-runner.ps1"; powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\noyau-runner.ps1" ABCD-EFGH` | Scheduled task “Noyau Runner” at sign-in, without a window |

- Requires Node.js 18 or later. No npm dependencies.
- Configuration (mode 600): `~/.config/noyau-runner/config.json`, `~/Library/Application Support/noyau-runner/config.json`, `%APPDATA%\noyau-runner\config.json`.
- macOS and Windows use `supervise` to restart `run` after a failure or update and to stop after revocation. systemd does the same with `RestartPreventExitStatus=78`.

## Share services

```sh
node noyau-runner.mjs share tcp ollama 127.0.0.1:11434 --protocol http --app ollama
node noyau-runner.mjs share mcp unity --app unity -- unity-mcp --stdio
node noyau-runner.mjs list
node noyau-runner.mjs unshare blender
node noyau-runner.mjs auto-update on    # updates signed with the release key; disabled by default
```

## In Noyau

| Resource | What agents see |
|---|---|
| `tcp` | Port `127.0.0.1:<port>` on the Noyau host; send `<key>\n` as the first line before any data |
| `tcp` + `--protocol http` | Same port; use the header `Authorization: Bearer <key>` or `X-Noyau-Key` (Ollama, llama-server, LM Studio, opencode serve) |
| `mcp-stdio` | Tools named `<resource>__<tool>` in Noyau MCP (`/api/mcp`), or direct MCP endpoint `/api/runners/<id>/mcp/<resource>` |

- `GET /api/runners` returns `nrk_…` keys only to profiles allowed to use the runner, not to read-only API tokens.
- Removing someone from the share rotates the keys and closes active local connections.
- Blender example: `examples/fake-blender.mjs` (mock Blender, JSON over TCP 9876) and `examples/fake-blender-mcp.mjs` (MCP over stdio). On the PC, run:
  `node noyau-runner.mjs share mcp blender --app blender -- uvx blender-mcp`.

## Protocol

| Item | Details |
|---|---|
| Transport | WebSocket `/ws/runner` on the Noyau HTTPS port, `Authorization: Bearer nyr_<id>_<secret>` |
| TLS | System-trusted certificate, or a pinned public key (SHA-256 SPKI) supplied during pairing |
| Frame | `[type u8][stream u32][payload]`; stream 0 carries JSON control frames (`hello`, `welcome`, `ping`, `pong`) |
| Streams | `OPEN` / `OPEN_OK` / `OPEN_FAIL` / `DATA` / `ACK` / `END` / `RESET` ; even IDs for the server, odd IDs for the runner |
| Flow control | 1 MB of credit per stream, returned by `ACK` |
| Updates | Disabled by default; enable with `auto-update on`. When `welcome.bundle.hash` changes, the runner downloads the files and `bundle.sig`, verifies the signature with the release key pinned in `protocol.mjs`, then exits with code 75 so the service restarts it. |

## Security

- Noyau stores only the token's SHA-256 hash. The runner never displays the token.
- Both sides enforce an allowlist: the runner declares its shares, and the owner can disable them in Noyau. The runner never advertises `shell`.
- Automatic updates are disabled by default. When enabled, the runner installs only bundles signed by the Noyau release key (`release-keys/`), never based solely on a hash supplied by the server.
- Revocation closes the connection immediately (code 4401). The runner exits with code 78 and is not restarted.
- Access log: `.data/runners/audit.jsonl` (pairing, connection, stream opens, refusals, MCP tool calls, byte counts, and revocation).
