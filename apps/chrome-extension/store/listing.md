# Chrome Web Store listing

## Name

Noyau for Chrome

## Summary (132 characters max)

Talk to the agents on your own Noyau server from any page: answer their questions, chat, and send them the page you are reading.

## Category

Developer Tools

## Language

English

## Description

Noyau for Chrome puts your Noyau agents in Chrome's side panel. It connects to your own, self-hosted Noyau server and to nothing else.

What you can do:
• See every agent and its state at a glance, those waiting for you first.
• Answer an agent's question or approve an action in one click.
• Read an agent's recent conversation and write to it.
• Start a new agent from any page, with that page attached.
• Attach the page you are reading to a conversation: its address, title and your selection or the visible text.
• Lend a tab to an agent: it reads and acts in that tab with your session, on the sites you allow, under a visible "agent is using this tab" bar with a Stop button.

Private by design:
• No account with us, no analytics, no remote code. Your data goes only to your server.
• Pages are read only when you click "Attach this page" or while you lend a tab. Password fields, payment fields and anything typed in forms are never read, and an agent can never type into them.
• Connect with a one-time code from Noyau Settings. The extension never asks for your password.
• Each browser has its own key, stored encrypted, that you can disconnect from Noyau at any time.

Requires a Noyau server (open source, self-hosted): https://getnoyau.com

## Single purpose (for review)

Lets the user follow and drive the AI agents running on their own Noyau server from Chrome's side panel, and send them the current page on request.

## Permission justifications (for review)

- sidePanel: the whole interface is a side panel.
- storage: keeps the user's server address and an encrypted access key.
- activeTab: reads the current tab only when the user selects "Attach this page" or the toolbar icon.
- scripting: runs the one-time page reader in that tab after the user's click, and, while the user lends a tab to an agent, the agent's actions and the "agent is using this tab" bar in that tab only; no content script runs otherwise.
- contextMenus: adds "Attach this page to Noyau" to the right-click menu.
- Host permissions (`http://*/*`, `https://*/*`, localhost, 127.0.0.1): to call the user's own self-hosted Noyau server, whose address is only known when the user connects, and to run an agent's actions in a tab the user lends or an agent tab the user allows, including a site the user approves from Noyau while away from Chrome. No page is read or changed otherwise, and no other server is contacted.
- `<all_urls>`: `tabs.captureVisibleTab` requires it. Used only while the user watches a tab they lent from their own Noyau, on a page where Chrome refuses the debugger; the picture goes to the user's own server.

## Remote code

No. All code is in the package.

## Data usage (for the privacy form)

- Website content: yes, only the page the user explicitly attaches, or the tab the user lends to an agent while it is lent, sent to the user's own server.
- Authentication information: an access key for the user's own server, stored encrypted locally.
- Not collected: personally identifiable information, health, financial, personal communications beyond what the user types to their agents, location, web history, user activity.
- Not sold, not used for anything unrelated to the single purpose, not used for creditworthiness.

## Privacy policy URL

https://getnoyau.com/docs/chrome-extension-privacy/

## Screenshots (1280×800)

Produced by `e2e/chrome-extension.spec.mjs`: `.data/e2e-results/chrome-extension-store-home.png`, `-store-new-agent.png`, `-store-chat.png`, `-store-lend.png`.

## Package

`node scripts/build-chrome-extension.mjs` › `dist/noyau-chrome-<version>.zip`.
