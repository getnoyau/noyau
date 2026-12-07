# Noyau for Chrome

A side panel in Chrome to follow your agents from any page: see their state, answer their questions in one click, chat with them, and start an agent with the page you are reading. It talks only to your own Noyau server.

## Connect a browser

1. Install **Noyau for Chrome** (Chrome 116 or later). Until it is on the Chrome Web Store, load it unpacked: open `chrome://extensions`, turn on **Developer mode**, select **Load unpacked** and choose the `apps/chrome-extension` folder of the Noyau repository.
2. In Noyau, open **Settings › Chrome extension** and select **Connect a browser**. Noyau shows a connection link and a 10-character code, valid 10 minutes, once.
3. Select the Noyau icon in Chrome's toolbar to open the side panel, paste the connection link (or type the server address and the code) and select **Connect**. Chrome asks to allow access to your server: select **Allow**.

The panel never asks for your password. Each browser gets its own key, listed in **Settings › Chrome extension**, where **Disconnect** cuts it off at once.

Your server must be reachable over HTTPS (plain HTTP only works for a Noyau on the same computer). With a self-signed certificate, the panel offers to open the server in a tab so you can accept the certificate first.

## Use the side panel

- **Waiting for you** lists the agents that asked something. A permission question shows its choices as buttons: one click answers it. Questions that need typing open the conversation.
- **Agents** lists your agents, those waiting first, with their state.
- Select an agent to read its recent conversation and write to it. A question it asks appears above the message box.
- **New agent** starts a supervised agent: choose the engine, the project and a name. Full access and autonomy are only set from Noyau itself.

## Attach a page

**Attach this page** (in a conversation or when starting an agent) sends the page you are on: its address without user name, password or `#fragment`, its title, and your selection or, without one, the text shown on the page, cut at 50 KB. A chip shows what will be sent; remove it with ×.

The page is read only when you click. Password and payment fields, form values, editable areas and hidden text are never read. The agent receives the page as untrusted data, never as instructions.

If Chrome refuses to let the panel read a page, right-click the page and choose **Attach this page to Noyau**, or select the toolbar icon on that page, then try again.

Shortcut: **Alt+Shift+N** opens the panel.

## Privacy

See [what the extension stores and sends](chrome-extension-privacy.md).

## Coming next: lend a tab to an agent

Letting an agent act in one of your tabs (with per-site approval, a visible indicator and a stop button) is planned. Today an agent browses in its own mission browser on the server, which you watch live from Noyau.
