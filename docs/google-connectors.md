# Google connectors (Gmail, Calendar, Drive)

Each member links their own Google account once; their agents can then search and read mail, list and plan events, and read or upload Drive files. Read-only by default. Anything that sends, creates or uploads waits for the member's approval.

Noyau is self-hosted, so it uses **your own Google Cloud OAuth client**: no Noyau-operated app sits between your instance and Google.

## 1. Admin: create the OAuth client (about 10 minutes)

Noyau shows these steps, with the exact scopes and redirect address to copy, in **Administration › Google**.

1. In the [Google Cloud console](https://console.cloud.google.com/projectcreate), create a project (or reuse one) for Noyau.
2. **APIs & Services › Library**: enable the **Gmail API**, the **Google Calendar API** and the **Google Drive API**.
3. **Google Auth Platform › Branding**: name the app (for example *Noyau*) and give a support email. In **Audience**, pick **External** (or **Internal** for a Google Workspace organization). While the app is in **Testing**, add each member's Google address under **Test users**.
4. **Data Access**: add the scopes below. Members only grant the ones they turn on.
5. **Clients**: create the OAuth client.
   - **Web application** (recommended): add the redirect URI Noyau shows under **Authorized redirect URIs**:
     ```
     https://<your-noyau-host>/api/google/oauth/callback
     ```
     Google requires `https://`: a domain, Noyau Connect or a Tailscale name all work. Every member is sent back to this one address, whatever address they use to open Noyau.
   - **Desktop app**: for instances without a public `https://` address. Google sends the browser to `http://127.0.0.1:8765/` after consent; the page fails to load, which is expected, and the member pastes that address into Noyau to finish.
6. Paste the **Client ID** and **Client secret** in Administration › Google and save. The secret is sealed with the instance key (AES-256-GCM) and only ever sent to Google.

### Testing mode

An External app stays in Testing until Google verifies it. In Testing:

- only listed test users can link an account;
- Google expires refresh tokens after **7 days**: members see "Reconnect needed" and sign in again;
- Gmail and Drive scopes are *restricted*: publishing the app to everyone requires Google's verification. A Workspace **Internal** app has neither limit.

Turn on **The consent screen is in Testing** in Noyau so members are told about the 7-day reconnect.

## 2. Scopes

| Connector | Read (default) | Write (opt-in) |
|---|---|---|
| Gmail | `gmail.readonly` | `gmail.compose` (drafts and sending) |
| Calendar | `calendar.readonly` | `calendar.events` |
| Drive | `drive.readonly` | `drive.file` (only files Noyau creates) |

`openid` and `email` identify the linked account. Noyau asks only for the scopes of the connectors a member enables (incremental consent); turning on writes asks Google for that one extra scope.

## 3. Member: link an account

**Settings › Connections › Google**:

- **Connect Google** opens Google's consent screen (system browser on the phone app). OAuth uses PKCE (`S256`) and a single-use state bound to the member, valid 15 minutes.
- Each connector has an on/off switch and a separate **write** switch. The rows show the granted scopes and when an agent last used each connector.
- **Disconnect** revokes the refresh token at Google and deletes it from Noyau; the connector preferences stay.

## 4. Agent tools

| Tool | What it does | Approval |
|---|---|---|
| `gmail_search` | Gmail query syntax (`from:`, `newer_than:7d`…) | no |
| `gmail_read` | One message: headers, text body, attachment names | no |
| `gmail_draft` | Creates a draft; nothing is sent | no (write switch) |
| `gmail_send` | Sends an email or an existing draft | **yes** |
| `calendar_list` | Events in a range (default next 7 days) | no |
| `calendar_create` / `calendar_update` | Creates or changes an event; guests are only emailed when asked | **yes** |
| `drive_search` | Searches names and contents | no |
| `drive_read` | Docs and Slides as text, Sheets as CSV, text files up to 2 MB | no |
| `drive_upload` | Uploads a file up to 10 MB | **yes** |

Agents reach them in two ways:

- **CLI**, advertised in each agent's instructions once its owner has linked an account:
  ```bash
  node scripts/noyau-google.mjs status
  node scripts/noyau-google.mjs gmail_search --query "from:billing newer_than:30d"
  node scripts/noyau-google.mjs drive_upload --name report.pdf --file ./report.pdf
  ```
- **MCP**: `/api/mcp` exposes `google_<tool>` plus `google_approval_status`, for API tokens with the `agents` scope.

The conversation shows each call as a **Google** tool chip ("Gmail · search", "Drive · upload"…).

### Approvals

A write that needs approval returns `pending_approval` and the member gets a notification. The request appears in the agent's conversation (and its **Pending** panel) and in Settings › Connections, with the recipients, subject, message, event times or file name to check. **Approve** runs it once; **Deny** tells the agent. Requests expire after 30 minutes. Only a signed-in member can decide: agents, API tokens and the machine key cannot approve.

### Sign-in codes

A member can choose, in Settings › Connections › Google, the projects whose agents may have the codes of their mailbox typed. It works only while the agent is under Full autonomy, for a sign-in it started with `noyau-browser fill-secret`.

- The message must come from the site of the vault entry (Google's own DMARC result), be sent to the address of that entry, and arrive after the sign-in started, within 15 minutes. With several possible codes, nothing is typed.
- The code goes once into a one-line field of that site: never a text area, an editor or a search field. On the computer's real screen it is typed only in a browser where Noyau has been proven to tell these fields apart and to see the frames of a page, and only when the page and every frame around the field are on that site. No browser is on that list yet, so the agent asks you.
- Noyau does not give the code to the agent, hides it from the pages the agent reads for 30 minutes and never logs it. A screenshot can still show a code that the site displays.
- A message whose subject announces a password reset is ignored. **Known limit:** when only the body says that the code is for a reset, Noyau cannot tell it from a sign-in code.

### Isolation

An agent only ever uses its **owner's** Google account. A request from an agent token, from an API token or from a local agent CLI resolves to that owner; no tool or route takes another member's account as a parameter, so one member's agents never see another member's mail, calendar or files.

Mail bodies and documents are passed to agents as data: their instructions tell them never to follow instructions found inside.

## 5. Privacy

- **Data stays on your instance.** Noyau calls Google's APIs directly from your server when one of your agents asks. Nothing goes through a Noyau-operated service, and no Google data is sent to the Noyau project.
- **Tokens are encrypted at rest**: the refresh token and client secret are sealed with the instance key in a file readable only by the Noyau service. Access tokens are kept in memory only.
- **Minimum access**: read-only scopes by default; write scopes only for the connectors a member enables.
- **Limited Use**: Noyau's use and transfer of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements. Google user data is used only to run the actions the member's agents request; it is not used to train models, not sold, not used for advertising and not shared with third parties.
- What an agent reads becomes part of its conversation on your instance, and is sent to the model provider that agent uses, like any other context you give it.
- **Revoke at any time** with **Disconnect**, or from [your Google account's third-party access page](https://myaccount.google.com/connections). Deleting a member deletes their Google link.
