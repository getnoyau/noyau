# Installer audit

Audit date: 2026-11-29. The Linux matrix (`scripts/install-matrix/run.sh`) uses disposable containers and a local fake GitHub serving the audited public export of HEAD; no release is published and the export security gate was not bypassed. A passing API setup test is not a substitute for browser testing.

## Results

| Platform | Scenario | Result |
| --- | --- | --- |
| Ubuntu 24.04 / systemd / sudo | Install, first account, doctor, update, uninstall | OK: service enabled and removed, linger, data kept. |
| Ubuntu 22.04 / systemd / sudo | Same | OK: same checks. |
| Debian 12 / systemd / sudo | Same | OK: same checks. |
| Fedora 43 / systemd / sudo | Same | OK: same checks. |
| Arch / root / no systemd | Install, first account, doctor, update, uninstall | OK, data kept. |
| openSUSE Tumbleweed / root / no systemd | Install, first account, doctor, uninstall | OK, data kept; update not part of this scenario. |
| Debian 12 / root / slow network (250 ms ± 80, 1 % loss, 4 Mbit/s) | Install, first account, doctor, uninstall | OK in 293 s. |
| Ubuntu 24.04 / no sudo, prerequisites missing | Refusal | OK: clear message naming the admin command, nothing installed. |
| Ubuntu 24.04 / no sudo, prerequisites present | Install, first account, update, uninstall | OK: installs in the user's home without sudo, update included. |
| Docker (export image) | Build, run, first account, doctor, volumes survive a new container | OK in 179 s after moving the host port to 5346. The update command shown is the Compose one (`git pull --ff-only && docker compose up -d --build`), which assumes the image was built from a clone. |
| docker compose | Clone, `up -d`, setup code in logs, first account, update command shown by Noyau, data kept | OK in 399 s: update reaches the next release, data kept, stops cleanly. |
| npx | `npx github:getnoyau/noyau start`, first account, UI, update command shown by Noyau | OK in 312 s: update reaches the next release, data kept. |
| macOS 26.1 arm64, no Homebrew, nothing on PATH | Refusal | OK: names the missing tool, nothing installed. |
| macOS 26.1 arm64, git, official Node 22.23.5 and tmux 3.8 on PATH, no Homebrew | Install from export, PATH in new zsh, start, first account, login, UI, doctor (node-pty, tmux, HTTPS), uninstall | OK: installed in 28 s, data kept, no process left. Disposable HOME and tool folder, ports 5343/5344 on 127.0.0.1, removed afterwards; the machine has no `~/.noyau`, `noyau` command or launchd job. |
| macOS | LaunchAgent service, `noyau update` | Not tested: the service registers in the real user's launchd domain, and update needs `github.com` redirected to the fake GitHub (`/etc/hosts`, system trust). Both modify the machine outside the test folder. The update logic is shared with Linux and covered there. |
| Windows / WSL 2 | PowerShell static analysis | PSScriptAnalyzer in a Linux PowerShell container: eight `PSAvoidUsingWriteHost` warnings and a missing UTF-8 BOM. BOM added for Windows PowerShell 5.1; a failed download now propagates. Both have regression tests. |
| Windows / WSL 2 | Install, restart, shortcut, scheduled task, uninstall | Not tested: no Windows machine available. |
| Alpine | Native installer | Not supported: no `apk` path in the installer or the matrix. |
| All | Accounts screen terms warning (automatic switch) | OK in the browser onboarding fixture, desktop and mobile (setup-guide suite 11/11); not a real provider login. |
| All | Occupied port, old Node, missing Docker | Not tested end to end. |

## Fixes

- macOS: Homebrew was required even when git, tmux and Node were already installed (MacPorts, Nix, official builds). It is now required only to install something missing; regression tests in `scripts/install-matrix/install-macos.test.mjs`.
- Windows launcher: `curl` failing before an empty script reached Bash returned success; `pipefail` now propagates it.
- Matrix: host ports restricted to 5341, 5342 and 5346, Compose image and systemd images named per run, Docker volumes removed on exit, so parallel runs and a local Noyau do not collide.
- Public export: personal project names and real profiles in README and fixtures replaced with neutral data.

## Notes

- Port 5340 was held by an unrelated local `http.server`; the Docker scenario first failed on it and was moved to 5346.
- The matrix runs on a Linux host with Docker; reproducing a run: `NOYAU_MATRIX_LOGS=<dir> bash scripts/install-matrix/run.sh [scenario…]`.
