# Telegram

Drive your agents from Telegram: list them, talk to one, start a new one in a project, answer their questions with
buttons, and get their replies, alerts and files on your phone. Each profile connects its own bot; the bot answers
only the Telegram accounts that profile links.

## Set up

1. In Telegram, open [@BotFather](https://t.me/BotFather), send `/newbot`, then pick a name and a username.
2. In Noyau, open **Settings → Telegram**, paste the token BotFather gives you and select **Connect bot**.
3. Select **Link my Telegram**. Send the 8-character code to your bot (or open the link on the phone where Telegram
   is installed). The code works once and expires after 10 minutes.

Your Telegram account then appears under **Linked Telegram accounts**. You can link up to 10 accounts, unlink one at
any time, or remove the bot.

## Commands

| Command | What it does |
| --- | --- |
| `/agents` | Lists your agents with a button to pick one |
| `/use name` | Talks to an agent (exact name, start of the name, part of it, or its number in `/agents`) |
| `/new project: task` | Starts an agent in a project with this task; `/new` alone shows your projects |
| `/projects` | Lists your projects |
| `/cancel` | Cancels a `/new` in progress |

Plain messages go to the current agent. The bot reacts with 👀 when the message reached it.

- **Photos and files** (up to 20 MB, Telegram's limit for bots) are uploaded to the agent, with their caption.
- **Voice notes** are transcribed on your server, then sent as text. This needs the voice engine (a Vosk model) and
  `ffmpeg`; otherwise the bot says it cannot transcribe.

## What the bot sends you

- **Replies**: when an agent you talk to finishes, its last message, split into parts of 4096 characters at most.
- **Alerts**: the same events as push notifications (an agent finished, or waits for you). Chats get alerts for the
  agents they talk to, and for any agent no open Noyau screen is watching.
- **Questions**: when an agent asks to approve an action or pick an option, the alert carries one button per answer.
  Free-text or multiple-choice questions are answered in Noyau.
- **Files**: images and files the agent delivered during the turn. Images up to 10 MB come as photos, other files up
  to 50 MB as documents; larger files stay in Noyau.

## Security

- The token is sealed on the server (AES-256-GCM, key file next to the data) and never shown again or written to logs.
- Only linked private chats are served. Messages from any other chat or group are ignored; link attempts are limited
  to 5 every 10 minutes per chat.
- The bot acts with the profile's own rights, through a short-lived token restricted to the routes it needs (agents,
  projects, messages, questions, uploads). It cannot reach Settings or Administration.
- A profile without the agents right cannot connect a bot.
- Every action is recorded in the bot's activity (link, unlink, message, agent started, answer, file), without the
  message text. **Settings → Telegram → Recent activity** shows the last entries.

## Long polling and webhook

By default Noyau asks Telegram for new messages (long polling): nothing to open, it works behind a router.

When the server has a public HTTPS address (**Administration → Remote access**), the **Webhook** switch lets Telegram
call `/api/webhooks/telegram/<bot id>` instead, with a secret header checked on every call. Turn it off to go back to
polling.

## Limits and retries

Messages are spaced to stay under Telegram's limits (one per second per chat). When Telegram asks to wait (429), Noyau
waits the time it gives; network errors and 5xx answers are retried with backoff. Markdown in agent replies is escaped
for Telegram, code blocks included; if Telegram still refuses the formatting, the text is sent plain.

## Configuration

| Variable | Default | Use |
| --- | --- | --- |
| `NOYAU_TELEGRAM_API_URL` | `https://api.telegram.org` | Another Bot API server (a self-hosted one, or a fake for tests) |
