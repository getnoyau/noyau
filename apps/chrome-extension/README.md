# Noyau for Chrome

MV3 side panel that talks to the user's own Noyau server. No bundler, no dependencies, no remote code: `src/` ships as written.

User guide: `apps/site/docs/en/chrome-extension.md`. Privacy: `apps/site/docs/en/chrome-extension-privacy.md`.

## Develop

- Load unpacked: `chrome://extensions` › Developer mode › **Load unpacked** › this folder.
- Pair: Noyau **Settings › Chrome extension › Connect a browser**, paste the link in the panel.
- Unit tests (node): `node --test apps/chrome-extension/test/`.
- End to end (real extension + isolated Noyau, needs `npm run build` first; heavy): `PW_PORT=53xx npx playwright test e2e/chrome-extension.spec.mjs`. It also writes the store screenshots to `.data/e2e-results/chrome-extension-store-*.png`.
- Store package: `node scripts/build-chrome-extension.mjs` › `dist/noyau-chrome-<version>.zip` (manifest, icons, `src/` only).

## How it fits together

| Piece | Role |
|---|---|
| `apps/server/chrome-extension.js` | One-time pairing codes (10 chars, hashed in memory, 10 min, single use, throttled), `/api/extension/*` routes, page attachments saved as untrusted Markdown in the owner's upload folder. |
| `apps/server/api-tokens.js` | The `extension` scope: an API token with its own allowlist (agents, conversations, questions, start, message, attach). Never settings, tokens, files or the terminal. Agents started from the extension are supervised only. |
| `apps/web/src/chrome-extension-settings.jsx` | Settings section: code + connection link, list of paired browsers, disconnect. |
| `src/vault.js` | Token sealed with AES-GCM; the non-extractable key lives in IndexedDB, only ciphertext in `chrome.storage.local`. |
| `src/api.js` | The only network code: bearer token, `credentials: "omit"`, one origin. |
| `src/capture.js` | Click-only page reading: text nodes only (never field values), skips forms, editable and hidden parts; URL without credentials or fragment; 50 KB cap. |
| `src/sidepanel.js` | Connect, home (waiting questions with one-click answers, agents), chat, new agent. Elements built from text nodes only. |
| `src/background.js` | Opens the panel from the toolbar; right-click **Attach this page to Noyau**. |

## Permissions

`sidePanel`, `storage`, `activeTab`, `scripting`, `contextMenus`; host access to `localhost`/`127.0.0.1`, and to the user's server, requested at pairing (`optional_host_permissions`). No content scripts, no `tabs`, no `externally_connectable`.

## Next: lend a tab to an agent

Not shipped yet. Plan, reusing the mission-browser action model (`apps/server/routes/mission-browser.js`: `open`, `read`, `action`, `screenshot`, `control`):

1. Server: a "lent tab" driver behind the same `missionBrowsers` interface, backed by a long-poll/SSE channel to the extension instead of a server-side Chromium (`/api/extension/lend/:sessionId` for actions, results posted back).
2. Extension: **Lend this tab** in a conversation, `chrome.permissions.request` for that one site (per-site approval remembered in `chrome.storage.local`), a tab-group/badge indicator, a **Stop** button in the panel and on the page; actions executed with `chrome.scripting` (click, type, read), never on password or payment fields.
3. Agent side: the existing `noyau-browser` commands work unchanged; "taken over" semantics when the user acts in the tab.
4. Store review: needs the `tabGroups` permission and an updated privacy page.
