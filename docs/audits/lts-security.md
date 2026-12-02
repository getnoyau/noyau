# LTS security and multi-user review

Date: 2026-12-01. Branch: `agent/lts-security` (base `c1dd983`, 0.267.5).
Scope: cross-profile authorization, agent and API tokens, path traversal, command injection, SSRF/XSS/CSRF/cookies, login rate limiting, secrets. Earlier audits (`isolation-comptes.md`, `contre-audit-securite.md`, `securite-client-2026-11.md`) were read first; their findings are not repeated.

## Findings

| # | Issue | Severity | Status |
|---|---|---|---|
| 1 | Member project setup could point the worktree location or external repos outside the member's folders; git and auto-approved `runOnWorktreeCreate` scripts then ran on the host, outside the bwrap sandbox | High | Fixed |
| 2 | `tmux send-keys -l <literal>`: a literal starting with `-` was parsed as options (e.g. `-t` of another session), so typed text could land in another profile's agent | High | Fixed |
| 3 | Todo: a list owner could tag its own tasks or folders with a project it cannot write (raw Markdown keeps any `projectId`), pushing them onto that project's members as writable items | Medium | Fixed |
| 4 | Note attachments: the content-addressed file id acted as a capability; after a share was revoked, the former reader could cite the id in its own note and read the file again | Medium | Fixed |
| 5 | `/manifest.webmanifest?profile=<id>` is unauthenticated and returns the profile's display name; ids are slugs of names | Low | Accepted (see below) |
| 6 | A write collaborator could credit a task or comment to anyone (`authorKind: "agent"` + any `author`), or rewrite existing comment authors through `PATCH /api/todos/:id` | Low | Fixed |

### Fix details

1. `ProjectSetupService.assertPaths` (server/project-setup.js): saving a location or external repo outside `directoryAllowed(owner)` is refused with 403 unless the project owner is an admin. At worktree creation, `safeConfig` drops such stored values instead of failing, and when the default sibling `.noyau-worktrees` is off limits the worktree goes to `<repo>/.noyau-worktrees`, added to `.git/info/exclude`. Tests: `test/project-setup.test.js` "member project: worktree location and external repos stay inside the owner's folders" and "member project: the default worktree folder moves inside the project when its sibling is off limits".
2. `sendKeys` and `acceptTrustPrompt` (server/tmux.js) pass `--` before the literal. Test: `server/tmux-failure.test.js` "literal keys starting with a dash are never read as tmux options".
3. `todo-access.js`: a project grant counts only if `ownerWrites(projectId)` (the list owner may write the project). Test: `server/todo-access.test.js` "a project tag counts only when the list's owner may write to that project".
4. `NoteFiles.citable` + `NotesService.citable`: on create/update, every newly added `/api/notes/files/<id>` reference must already be readable by the author (upload or import grant, or a readable note citing it); references already in the previous body stay allowed. Imports (`note-import`, Obsidian, OneNote) now grant the importer. Refused with 403. Test: `server/note-import.test.js` "note files: a revoked reader cannot keep a file by citing its id in a note of its own".

5. Not fixed (see below).
6. `todoAuthor` (server/index.js): a person is always credited as its profile; an agent token as its session name; an API token as `MCP · <token name>`; only the machine key may name an agent. `keepCommentAuthors` keeps author, kind and date of existing comments on `PATCH`, and credits new entries to the caller. Test: `server/todo-authorship.integration.test.js`.

### Not fixed, with reason

- 5: the browser fetches the manifest without credentials, and a per-profile name and start URL are needed for the PWA install. The leak is limited to confirming that a slug exists. The primary profile gets no suffix.

## Verified, no change needed

| Area | Result |
|---|---|
| 0.267.0: current password required | `ownPasswordUnconfirmed` on `POST /api/profiles/:id/password` and `PATCH /api/profiles/:id`; throttled to 5 tries; other sessions signed out. Tests: `server/password-lockout.test.js`, `e2e/account-current-password.spec.mjs` |
| 0.267.0: device cookie counter | `server/known-device.js`: separate failure counter per known device, per-address limit (commit `3bc69f1`) |
| 0.267.0: push relay bound to account | Relay-refused foreign devices are dropped (`native-push-service.js`, `test/noyau-home.test.js`) |
| Agent tokens | Deny by default (`agent-route-policy.js`): only `GET /api/profiles` among profile routes; password change refuses `agentSessionId` and `apiTokenId` |
| API tokens | Allowlist by scope (`api-tokens.js`); no profile, admin, token or vault routes |
| Login rate limiting | Per address and per identifier throttles, attempts logged without secrets |
| XSS | All ReactMarkdown uses `skipHtml`; Mermaid `securityLevel: strict`; served files get a sandbox CSP (`sendConfined`) |
| Cookies / CSRF | HttpOnly, SameSite=Strict, Secure on HTTPS |
| SSRF | Outbound fetches restricted to fixed hosts or checked URLs; relay signs requests with nonces |
| Path traversal | `directoryAllowed` resolves real paths; note file ids are `[0-9a-f]{32}` only |
| Notes, threads, vault, reminders, automations, calendar, finance, groceries, shares, sessions, git routes, MCP OAuth | Owner, shared and read-only roles enforced (404 when hidden, 403 when read-only) |

## Secrets

- Tree: no secret patterns found.
- History (paths only): private-key blocks in `server/vault.test.js` and `server/agent-memory.test.js`; API-key and JWT shapes in `server/agent-map.test.js`. All are test fixtures (redaction and encryption tests). No `.env`, key, keystore or credentials file was ever committed.

## Founder decisions

- Note file ids stay content-addressed: two profiles uploading the same bytes share one stored file (each still needs its own grant or a readable note to read it).
