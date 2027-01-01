# The application "Noyau" on a Mac

macOS records an approval for a program at one exact path, so a new Node version loses it and the windows say "node". With the application `Noyau.app` (`app.noyau.service`) in front of Node, they say "Noyau" and the approval follows its Developer ID signature.

## How it starts

- launchd runs `/bin/sh start.sh Noyau.app node --disable-sigusr1 server/index.js`.
- `start.sh` hands over to the application only when its signature verifies and it runs; otherwise, or with the `off` file, it starts Node directly.
- The launcher works only as launchd's job, starts Node once, passes signals on and ends with Node's exit code.
- The screen helper serves the server the application started, never a grandchild.
- What is granted to Noyau, its agents have too.

## Commands

| Action | Command |
|---|---|
| Sign (on the Mac whose Xcode holds the team) | `node scripts/sign-macos-screen-helper.mjs --app noyau` |
| Install | `node scripts/macos-app.mjs on --zip <zip> --restart` |
| Back to Node | `node scripts/macos-app.mjs off --restart` |

## Still to measure with the signed build

1. A real launchd start: Noyau answers, the log is written, no window and no Dock icon, also after a restart without a screen.
2. A crash of the server is relaunched; a killed application takes the server with it.
3. The name shown in the permission window and in Settings (the login item may show "sh").
4. An approval survives a second signed version and a Node change.
5. The signed screen helper serves this server and refuses an agent's script.
