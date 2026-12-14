# Noyau for Chrome: privacy

Noyau for Chrome is a side panel that talks to **your own Noyau server** and to nothing else. This page lists exactly what it stores, what it sends, and where.

## In short

- No account with us, no analytics, no tracking, no advertising, no remote code. The extension has no server of its own.
- It sends data only to the Noyau server address you entered when you connected it.
- It reads a page only when you select **Attach this page** (or the **Attach this page to Noyau** menu item), or while you lend that tab to an agent. It never reads password fields, payment card fields or anything typed in a form.

## What the extension stores in your browser

| What | Where | Why |
|---|---|---|
| Your Noyau server address | `chrome.storage.local` | To know where to connect. |
| The browser's key for that server, **encrypted** | `chrome.storage.local` (ciphertext) and IndexedDB (the decryption key, created non-extractable) | To call your server without asking you to sign in. It is never stored in clear and never synced to your Google account. |
| A page you just attached from the right-click menu, until the panel picks it up | `chrome.storage.session` (memory only, gone when Chrome closes) | To hand the page from the menu to the panel. |

Nothing goes to `chrome.storage.sync`. Your password is never asked for, typed or stored.

**Disconnect this browser** (in the panel's menu) revokes the key on your server and erases everything above. You can also disconnect any browser from Noyau, in **Settings › Chrome extension**; the extension then returns to its connection screen.

## What the extension sends, and only to your server

| When | What is sent |
|---|---|
| You connect | The one-time code shown in Noyau Settings, and a label such as "Chrome on macOS" to name the key. |
| The panel is open | Requests to list your agents, their state, their recent conversation and any open question. Nothing is polled while the panel is hidden. |
| You answer a question, send a message or start an agent | The answer you chose, the text you typed, and the engine, project and name you picked. |
| You attach a page | The page address **without** user name, password or `#fragment`; its title; and either the text you selected or the text shown on the page, cut at 50 KB. |

What is never read or sent when you attach or lend a page: the value of any form field (text boxes, text areas, menus, check boxes), password fields, payment card fields, one-time codes, editable areas, hidden text, cookies, browsing history and other tabs.

## Lending a tab to an agent

Only when you select **Lend this tab**, and only for that tab, until the lending ends:

- The agent may open other public web sites without asking, unless you turn on **Ask before an agent opens a new site** in Settings > Chrome for agents; addresses on your own computer always need your **Allow** in the panel.
- Each action the agent asks for (read, click, type, press a key, scroll, go to an address) runs in that tab, and its result goes to your server: the page address and title, and for a read the visible text of the page and the labels of its links, buttons and fields (never their values).
- The agent cannot type into password, payment card or one-time-code fields, and cannot open your Noyau server in the tab.
- The Noyau icon shows **ON** and a bar on the page says an agent is using the tab. Any click or key of yours in the page pauses the agent.
- **Stop lending** (panel), **Stop** (on the page), closing the tab or closing the side panel ends the lending at once.

On your server, an attached page is saved as a text file in your private upload folder, marked as untrusted content, and the agent receives a pointer to it. It is handled like any file you attach in Noyau.

## Permissions and why they are needed

| Permission | Use |
|---|---|
| Side panel | Shows Noyau next to the page. |
| Storage | Keeps the server address and the encrypted key (see above). |
| Active tab, scripting | Reads the current tab **once, when you ask**, to attach it; while you lend a tab, runs the agent's actions in it and shows the on-page bar. Without your click or a lending, the extension reads no page. |
| Context menus | Adds **Attach this page to Noyau** to the right-click menu. |
| Access to all `http` and `https` sites | Granted when you install the extension: Chrome warns that it can read and change your data on all websites. It is used only to reach your Noyau server, whose address you enter when you connect (`localhost` and `127.0.0.1` included, for a Noyau on the same computer), and, while you lend a tab or allow an agent tab, to run the agent's actions in that tab. No page is read or changed otherwise. |
| All sites (`<all_urls>`) | Lets Chrome take pictures of a tab you lent while you watch it from Noyau, on pages where the live view is refused. Only that tab, only while you watch, sent only to your server. |

## Self-signed certificates

If your server uses its own certificate, Chrome refuses the connection until you trust it. The panel then offers to open your server in a tab: accept the certificate there, then connect again. The extension never turns certificate checks off.

## Questions

Noyau is open source: the extension's code is in `apps/chrome-extension` of the Noyau repository. Report a privacy issue as described in [SECURITY.md](https://github.com/getnoyau/noyau/blob/main/SECURITY.md).
