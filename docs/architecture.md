# Architecture

One Node.js server per machine runs the agent CLIs in tmux and serves a React app to browsers, phones and the desktop shell. Decisions behind this shape: [`docs/adr/`](adr/).

## Modules

| Module | Path | Role |
|---|---|---|
| Server | `apps/server/` | Express 5 + WebSocket. Wires everything in `index.js`; HTTP handlers in `routes/`, business logic in `<area>-service.js` or `<area>/`, OS access in `platform/` |
| Agent runtime | `apps/server/tmux.js`, `sessions/`, `engine-registry.js` | Launches each engine's CLI in a tmux pane, reads its transcript, switches accounts and engines. `SessionReset.archive` is the only way an agent is closed with its conversation; `agent-auto-archive.js` calls it for finished agents, unless `agent-keep-reasons.js` finds one |
| Number of agents | `apps/server/agent-count/` | Decides, without acting yet, if a request starts now or waits, and why in one sentence (`decision.js`). `trial.js` notes what it would have decided, only where `agent-count-trial.json` exists in the data folder |
| Branch conflicts | `apps/server/branches/` | Every minute, trial merges of the branches that agents of one project have delivered and not landed, as each delivery order would do them. A conflict is told once, to whichever of the two agents is working, or else to the first to start again; never to the person, and nobody is woken. Git writes in a temporary object folder, never in the repository. `authors.js` names a branch's agent from what it ran; in doubt, nobody. `isNoise` stops the alerts of a project where they do not help |
| Runner | `apps/runner/` | Signed bundle run by the isolated agent user; executes commands for the server over a socket (`protocol.mjs`) |
| Web app | `apps/web/src/` | React 19, built by Vite into `dist/`. Views in `views/`, shared UI in `ui/`, locales in `locales/` |
| Shared | `packages/shared/` | Pure logic used by server and web (protocols, permission modes, parsing). No Node-only or DOM-only dependency at import time |
| Mobile | `apps/mobile/` | Capacitor shells (iOS, Android) that load the server's signed web bundle |
| Desktop | `apps/desktop/` | Electron shell around a local or remote server |
| Connect relay | `apps/connect/` | Cloudflare Worker + D1: accounts, pairing, push, end-to-end encrypted tunnel to an instance |
| Site | `apps/site/`, `scripts/build-site.mjs` | Static getnoyau.com, changelog, docs pages |
| Plugin SDK | `packages/plugin-sdk/`, `packages/plugin-kit/` | Plugin authoring; plugins run in sandboxed iframes |
| Chrome extension | `apps/chrome-extension/` | Lends a Chrome tab to an agent |

## Data flow

```
browser / phone / desktop ──HTTPS + WS──▶ apps/server ──tmux──▶ agent CLIs (claude, codex, …)
          ▲                                 │   ▲                      │
          │ signed UI bundle (mobile)       │   └── transcripts, hooks ┘
          │                                 ├──▶ .data/*.json (atomic writes)
phone ──E2E tunnel──▶ apps/connect relay ───┘    runner socket ──▶ isolated agent user (Linux)
```

- A request goes through `http/auth-service.js` (session cookie, API or agent token), then a `routes/` handler, then a service.
- Agent output reaches clients by WebSocket (`ws/`); clients send input through the same ordered tmux channel.
- State is JSON on disk under the data folder (`json-file.js`, `session-store.js`); no database.
- Agents call back into the server with their own token (`agent-tools.js`, hooks).

## Who may import what

Checked by `scripts/check-architecture.mjs` (in `npm test` and CI). Tests may import anything.

| From | May import | Must not import |
|---|---|---|
| `apps/web/src` | itself, `packages/shared`, npm packages | `apps/server` (talk HTTP) |
| `apps/server` | itself, `packages/shared`, `apps/runner/protocol.mjs`, `apps/web/src/locales/en.json` (source texts) | any other `apps/web` file |
| `packages/shared` | itself, npm packages | any `apps/*` |
| `apps/runner` | itself | `apps/server`, `apps/web` |

- No import cycles inside `apps/server`.
- Every relative import resolves to a file.
- Every `packages/shared` module starts with `// @ts-check`.

## Static checks

| Command | What | Where |
|---|---|---|
| `npm run typecheck` | JSDoc types of files starting with `// @ts-check` | `npm test`, CI |
| `npm run lint` | ESLint, real-error rules only; `node scripts/lint.mjs --changed` for touched files | CI |
| `node scripts/check-architecture.mjs` | The import rules above | `npm test`, CI |
| `node scripts/perf/bundle-budget.mjs` | Gzip size of the first paint (JS + CSS), and of the language table it waits for | CI |
| `node scripts/perf/budgets.mjs` | Gzip size each lazy view adds (+5 %), server start time, demo page heap; `--only site --site dist-site` for the site homepage heap | CI (site: by hand) |

Budgets live in `scripts/perf/budgets.json`; after a deliberate growth, run `node scripts/perf/budgets.mjs --update` and commit the file. GPU memory is not measurable headless, so the site has a heap budget only. A budget with `"enforce": false` only warns in CI; new budgets start that way and are enforced once public runners confirm their values. The server start budget is set by hand from runner numbers (`--update` leaves it alone).

New server modules opt in to type checking with `// @ts-check`; add JSDoc where inference stops.
