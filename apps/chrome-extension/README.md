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
| `apps/web/src/chrome-extension-settings.jsx` | Settings > Chrome for agents: code + connection link, list of paired browsers, disconnect; `chrome-agents.jsx` adds this Chrome's live status and each engine's own Chrome tool (`apps/server/chrome-agents.js`, one-click Codex setup). |
| `src/vault.js` | Token sealed with AES-GCM; the non-extractable key lives in IndexedDB, only ciphertext in `chrome.storage.local`. |
| `src/api.js` | The only network code: bearer token, `credentials: "omit"`, one origin. |
| `src/capture.js` | Click-only page reading: text nodes only (never field values), skips forms, editable and hidden parts; URL without credentials or fragment; 50 KB cap. |
| `src/sidepanel.js` | Connect, home (waiting questions with one-click answers, agents), chat, new agent. Elements built from text nodes only. |
| `src/lend.js` | Lending a tab: the panel long-polls `/api/extension/lend/:id/next`, runs each action in the lent tab (`operateInTab`), posts the result. Site access per lending, toolbar badge and on-page bar with **Stop**, take-over on any real click or key in the page. |
| `apps/server/lent-tabs.js` | The server half: actions queued per agent, checked like mission-browser actions, results reshaped and capped; `routes/mission-browser.js` routes an agent's commands there while its tab is lent. |
| `src/remote.js` | Watching and driving a lent tab from Noyau (the user's phone): `Page.startScreencast` frames posted to the server while the pane watches, the user's taps and keys replayed with `Input.dispatch*` through `chrome.debugger`. Page and Input domains only, plus `Emulation.setFocusEmulationEnabled` so text reaches the tab while Chrome is in the background. |
| `src/handover.js` | Hand-over: a page Noyau asks this browser to open for the user (bot check, sign-in), in a new tab with no host permission and no script. Only the user's screencast and input through `remote.js`; agent actions are refused. |
| `src/background.js` | Opens the panel from the toolbar; right-click **Attach this page to Noyau**; clears a lending whose panel closed; opens and drives the tabs agents ask for (`noyau-browser open --chrome`), once the user allows the site in the panel. |

## Permissions

`sidePanel`, `storage`, `activeTab`, `scripting`, `contextMenus`, `debugger`, `alarms` (wakes the hand-over inbox poll); host access to every `http`/`https` site (plus `localhost`/`127.0.0.1`), granted at install since 0.3.0 so that a site can be allowed from Noyau while the user is away from Chrome. It is used only to reach the user's server, to act in a lent tab or an agent tab while it lasts, and for `tabs.captureVisibleTab`. `<all_urls>` sits beside the `http`/`https` patterns because `captureVisibleTab` accepts nothing narrower; Chrome's install warning stays the same. Site approvals are Noyau's own (**Allow** in the panel, Settings > Chrome for agents), not Chrome prompts: `permissions.request` succeeds silently and `permissions.remove` cannot take back a site the manifest grants. No content scripts, no `tabs`, no `externally_connectable`.

## Lending a tab

1. **Lend this tab** in a conversation: the agent gets a message saying the tab is lent.
2. The agent uses the usual `noyau-browser` commands (`open`, `go`, `read`, `click`, `type`, `press`, `scroll`, `back`, `close`); `screenshot`, `record` and annotations stay mission-browser only.
3. Each action is pulled by the panel and run in the tab. With **Ask before an agent opens a new site** on, another site waits for **Allow** in the panel. Typing into password, payment or one-time-code fields is refused; `read` never returns field values.
4. A real click or key in the page by the user pauses the agent ("taken over") until **Hand back**.
5. Ends on **Stop lending** (panel), **Stop** (on-page bar), `close` (agent), a closed tab, a closed panel, or a disconnected browser.

No new permission: the badge uses `action`, the bar and actions `scripting`, sites the host access granted at install.

## Watching and driving a lent tab from Noyau

The Noyau browser pane (on the phone or another computer) shows a lent tab live, and the user drives it once they hold it (an agent's `ask`, or **Take over**).

- The server asks for frames only while a pane watches (`watch` signal in the action queue). The panel then attaches `chrome.debugger` to that one tab: Chrome shows its "started debugging this browser" bar until nobody watches. Cancelling that bar stops the sharing (the pane says so).
- Frames: `Page.startScreencast` scaled to the widest watching screen, one upload at a time (`POST /lend/:id/frame`), plus one still frame for a page that does not repaint. The debugger's focus emulation keeps a background tab painting, so the tab is not moved.
- When Chrome refuses the debugger on a page (one holding another extension's frame, such as a password manager's), frames come from `tabs.captureVisibleTab`, about one a second. It only sees a window's front tab, so a tab behind another one moves once to its own window, without focus, and returns to its place when the lending ends. No picture at all is reported as `hidden`: the pane says so and offers **Show in Chrome**.
- **Take over** never changes the tab in front of the user; only **Show in Chrome** does.
- Input: only from the user's own Noyau session (never the agent's), only while the user holds the tab; clicks, text, keys and wheel as trusted events (`Input.dispatchMouseEvent`, `insertText`, `dispatchKeyEvent`). What the user types is never logged.
- Hand-over: while paired, the background long-polls `/api/extension/handovers/next`. A request opens the page in a new tab of this Chrome; the user watches and drives it from Noyau, then hands back (the tab stays open). Agents cannot read or act in that tab.
- Agent tab: `noyau-browser open <url> --chrome` (social playbooks) has the background open the page in this Chrome and drive it like a lent tab: the panel asks the user to allow the site first; passwords are typed from the vault by Noyau (`fill`), never sent by the agent; the user takes the tab over and hands it back from Noyau at any time.
- The agent never gets the frames. `debugger` cannot be an optional permission in Chrome, so it is asked at install.
