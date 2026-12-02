# First run

After installation, Noyau needs an administrator account, at least one connected engine and a first project. This page walks through that first session. To install Noyau itself, see [Install](install.md).

## Open the first-run screen

At the end of the installation, the installer opens your browser on the first-run screen and passes a one-time setup code in the address (`#setup-code=...`). The code is read once and removed from the address bar.

If the browser did not open, or you closed it:

```bash
noyau open --setup        # open the first-run screen
noyau open --setup --print # only print the address
```

With Docker, the code is in the container logs:

```bash
docker compose logs noyau
```

## Create the administrator account

The screen is titled **First setup**, then **Create the administrator account**. This account manages the users and settings of this machine. It cannot see other accounts' content.

| Field | Notes |
|---|---|
| Setup code | Filled in automatically when you come from the installer ("Code filled in by the installer."). Otherwise, copy it from the terminal where Noyau started or from the `setup-code` file in the data folder. It works only once. |
| Name | Required, up to 50 characters. |
| Email | Optional. |
| Password and Confirm password | A strength meter shows how strong the password is. Both fields must match. |

Click **Create the account and sign in**. The `setup-code` file is deleted once the account exists. The footer of the screen lets you switch between English and French and between the light and dark theme before signing in.

## The setup assistant

Right after the first sign-in, Noyau opens the **Setup assistant**. It takes about five minutes and has seven steps:

| Step | What happens |
|---|---|
| Welcome | A short summary of what Noyau does, and a check of this machine (Node version, tmux, service). |
| Engines | Lists Claude Code, Codex, Antigravity and other engines, with their state: Installed, Not installed, Connected, Needs sign-in. |
| First project | Creates a project from a name, or points to an existing code folder. |
| Remote access | Explains how to reach Noyau from your phone or another computer. |
| Phone | Shows a QR code to open Noyau on your phone. |
| Modules | Lets you turn on optional features. Everything can be changed later in Settings. |
| First agent | Starts your first agent in the project you created. |

You can leave with **Skip the assistant** and reopen it any time from **Settings > Help and getting started**, from the Ctrl K palette, or from the help panel (press `?` outside a text field).

### Engines

Noyau resells no access: it drives the agents already installed on this machine, with your own subscriptions. You need at least one. For each engine, the step shows an install command and the sign-in command. Run them in a terminal on the machine: the screen updates by itself as soon as an engine is ready. For Claude Code and Codex, the step also offers an **Install** button (for example **Install Claude Code**).

From the command line, the installer can install engines for you:

```bash
curl -fsSL https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.sh | sh -s -- --engines claude,codex
```

### First project

A name is all it takes. Noyau then creates an empty folder with that name in your workspace folder. You can also point to the folder of code that already exists. A project groups agents that work on the same code: they share the folder, their files, their memory and their messages.

### Remote access and phone

The Remote access step offers the same choices as **Administration > Remote access**: local network only, VPN (Tailscale, WireGuard), Cloudflare tunnel, reverse proxy or built-in HTTPS, with the commands to run. Noyau works with or without a VPN. The Phone step waits for a phone to open Noyau and ticks itself once one has. The full guide is in [Remote access](remote-access.md).

## The getting-started checklist

The help panel keeps a checklist that ticks itself from the real state of Noyau:

- Connect an engine: Claude Code, Codex or Antigravity, signed in with your subscription.
- Create a first project: a code folder the agents share.
- Start a first agent: one task, one agent, in this project.
- Take the guided tour: two minutes to find your way around each screen.
- Open Noyau on the phone: app or browser, to reply from anywhere.

The guided tour starts once on its own after the assistant. You can replay it from the help panel.

## If something is wrong

- **Couldn't check the machine**: Noyau may still be starting, or an engine is slow to answer. Click **Retry**, or **Continue without checking** and use **Check again** later.
- **tmux missing** or an old Node version: the Welcome step shows the command that installs the missing tools. Node 22.13 or newer is required: run the installer again. If the service is not installed, the same card gives the command that starts Noyau with the machine.
- For a full diagnosis, run `noyau doctor`. Each problem comes with the command that fixes it.

## Next steps

- [Using Noyau](using.md) for daily use.
- [Remote access](remote-access.md) to reach Noyau away from home.
- [Backups](backups.md) to protect your data folder.
