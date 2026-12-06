# Desktop app (macOS, Windows, Linux)

Electron client in `apps/desktop/app`. It **does not bundle the server**: the server needs tmux and native modules (node-pty, sharp) and runs on macOS, Linux or WSL2. The app connects to a local or remote instance.

## What the app does

| Feature | Details |
|---|---|
| Connection | Looks for `https://localhost:4242` then `http://localhost:4242`; otherwise, you enter an address (remote server, Tailscale, LAN). Recent servers are remembered. |
| Local start | "Start Noyau" button: `noyau start` (macOS, Linux) or wakes up WSL (Windows). |
| Certificates | Self-signed accepted for localhost only; remote server: fingerprint shown, confirmed, then pinned. |
| Alerts | Native notification when an agent is waiting or has finished; click = opens the agent. Dock or taskbar badge = agents waiting. |
| System | Single instance, system tray (Windows, Linux), close = minimize, global shortcut `Ctrl/Cmd+Alt+N`, launch at login (menu). |
| Links | `noyau://session/<id>`, `noyau://view/<vue>`, `noyau://connect?server=<url>`. |

## Build

| Target | Command | Output (`apps/desktop/app/dist/`) |
|---|---|---|
| Windows, from Linux or macOS | `apps/desktop/app/scripts/build-win-docker.sh` (Docker, image `electronuserland/builder:wine`) | `Noyau-<v>-setup-x64.exe`, `-setup-arm64.exe`, `-portable.exe` |
| Windows, on Windows | `cd apps/desktop/app && npm ci --include=dev && npm run dist:win` | same |
| macOS (on a Mac) | `apps/desktop/app/scripts/build-mac.sh` | `Noyau-<v>-mac-arm64.dmg`, `mac-x64.dmg` and their `.zip` |
| Linux | `cd apps/desktop/app && npm ci --include=dev && npm run dist:linux` | `.AppImage` |
| CI | Actions → "App de bureau" → Run workflow (or tag `v*`) | artifacts `noyau-mac`, `noyau-windows` |

The version comes from the root `package.json`. Icons can be regenerated: `npm run icons` (from `apps/web/public/icon.svg`).

## Install

**Prerequisite: the Noyau server** (`docs/install.md`) on the same machine, or a reachable server address.

Installers: [getnoyau.com/download](https://getnoyau.com/download/) (your system's tab) or the [GitHub releases](https://github.com/getnoyau/noyau/releases), with `SHA256SUMS`.

### Linux
1. Install the server with `install.sh`.
2. `chmod +x Noyau-<v>-linux-x86_64.AppImage`, then open it.

### Windows
1. Install Noyau in WSL2 with `install.ps1`.
2. Run `Noyau-<v>-setup-x64.exe` (or `-arm64` on an ARM PC; `-portable.exe` for no installation).
3. SmartScreen (unsigned app): "More info" → "Run anyway".

### macOS
1. Install the server with `install.sh`.
2. Open the `.dmg`, drag Noyau into Applications.
3. First launch (app not notarized): macOS says it cannot verify Noyau, click "Done". Then open System Settings → Privacy & Security, scroll to "Noyau was blocked" and click "Open Anyway" (macOS 15 and later no longer accept right-click → Open). Alternative in a terminal: `xattr -dr com.apple.quarantine /Applications/Noyau.app`.

## Signing (later)

No secrets in the repository. To add to the repository's GitHub secrets once they come out of the vault:

| Secret | Use |
|---|---|
| `CSC_LINK`, `CSC_KEY_PASSWORD` | Developer ID Application certificate (.p12 in base64) |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Notarization |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | Windows signing certificate (optional) |

With `CSC_LINK` set, the config switches on its own to real signing and the hardened runtime; you still need to pass these secrets as `env:` in `.github/workflows/desktop.yml` and add `notarize: true` under `mac`.
