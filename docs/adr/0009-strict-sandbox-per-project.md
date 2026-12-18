# 0009 Strict sandbox per project, with a network gate in the server

## Context
Isolated agents (Agent isolation, `wrapOwn` in `apps/server/index.js`) already run in bubblewrap with a private HOME. Claude Code's own sandbox goes further on two points: no network outside allowed hosts and no `.env` reads. Turning Claude Code's sandbox on would break SSH, Docker and the test machine for every project, and it only covers Claude.

| Risk | Isolated agent | Strict sandbox (opt-in) |
|---|---|---|
| Reading `~/.ssh` | Hidden: private HOME, Git signs through the SSH relay | Same |
| Tokens exported in the shell | Cleared (`--clearenv`, allowlist) | Same |
| Writing outside the project | Real HOME untouched; `../x` lands in the private HOME | Folder above the project read-only |
| Reading `.env` | Readable | Read as empty (`/dev/null` over the `.env*` files at the top of each writable folder) |
| Outbound network | Open | Only `DEFAULT_ALLOWED_HOSTS` plus the project's hosts, on 443 and 22 |

## Decision
A project setting `strictSandbox: { on, hosts }`, administrators only, never an agent or an API token. Off by default: existing projects do not change.

- `sandbox.js` (`strict`): `--unshare-net`, a read-only tmpfs over the parents of the writable folders inside HOME, `/dev/null` over `.env*`.
- `net-gate.js`: per project, two Unix sockets of the server mounted at `/tmp/noyau-net`. One is a CONNECT proxy that checks the host name, refuses IP literals, resolves the name itself and refuses private addresses. The other is a pipe to the Noyau API.
- `net-bridge.mjs` runs first inside the sandbox: it turns the sockets back into `127.0.0.1:3128` and the API port, then starts the engine. Proxy variables point to it, and `GIT_SSH_COMMAND` uses it as ProxyCommand, so `git` over SSH still goes through the relay.

## Consequences
- Proven on a real server (`own-agent-isolation.integration.test.js`): `touch ../x`, `.env`, `curl` through and around the proxy fail; the API answers. By hand: `git ls-remote` over SSH to GitHub through the relay works.
- Plain HTTP is refused: the proxy would carry it in clear.
- Engines that ignore proxy variables (some Codex or Antigravity builds) lose the network in strict mode.
- `.env` files deeper than the top of a writable folder stay readable.
- Member agents (0007) do not use it yet.
