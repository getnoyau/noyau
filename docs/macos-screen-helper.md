# macOS screen helper

A Mac (macOS 14 or newer) offers screen control like any computer: off until the owner turns it on in Settings, and after
installing the helper described here. `NOYAU_MAC_SCREEN=0` takes it away (used by tests).

## Why a separate application

macOS gives Screen Recording and Accessibility to the program responsible for a process, and every process it starts
inherits them. A server holding them hands them to its agents' terminals, which could then capture and click with none of
Noyau's rules (measured on macOS 26.1). So they go to one small application, `~/Applications/Noyau Screen Helper.app`,
started by launchd as its own program. Neither the server nor tmux ever holds them.

## Use

- Install, allow, check, remove: Settings > Agents > Computer control, or `noyau screen-helper install|status|remove`.
  Permissions are asked and read from Settings only (the command is not served, see below).
- The card opens the pane of each permission on the Mac, follows its state while one is missing, and shows the app in
  Finder to drag it into a list. It never relies on a dialog of macOS.
- Settings guides the set-up one step at a time (service, install, Screen Recording, Accessibility, Input Monitoring,
  the switch, all agents, one real capture). A red marker stays while computer control is wanted and something is missing,
  and an agent that asks for the screen waits, with one alert per missing thing, then goes on by itself.
- Install downloads the signed build of the release when there is one (below). Else it builds the app on the Mac with
  the Xcode command line tools; without them it says which command installs them.
- It is started on demand and leaves after ten idle minutes. `noyau uninstall` removes it.
- Permissions: Screen Recording and Accessibility are needed; Input Monitoring is recommended (without it a key pressed
  while the agent types can be missed).

## The signed build

A release may carry `noyau-screen-helper-macos.zip` as a download: the helper signed with Noyau's Developer ID and
notarized. It is never a file of the repository, and no fingerprint of it is either. `drivers/macos/signed.js` downloads
the one of its own version and takes it only when macOS says Apple notarized it for Noyau's team and
`app.noyau.screen-helper`, and its `NoyauSourceHash` is that of this version's `helper.swift` (`helperHash` in `app.js`: the
licence line the public export adds does not count). Anything else is refused and nothing changes. Without it (no such download, no network) the helper is built on the Mac, as before; once a signed one is
installed it is never replaced by a local build.

With the signed build the permissions follow the team and the bundle id across updates (Apple's rule, not verified here).

Who already allowed an app built on the Mac: Settings offers "Move to the signed version", it never moves by itself. The
signature is another identity, so Screen Recording, Accessibility and Input Monitoring are asked once more, through the
guided set-up; Noyau clears the old entries first, so no switch is left on for nothing. Updates then keep them.

To make the download, on a Mac whose Xcode is signed in to Noyau's paid Apple developer account:

    node scripts/sign-macos-screen-helper.mjs

It signs and notarizes through Xcode, checks the result as an install does and writes the zip into `dist-screen-helper/`.
It reads no certificate or password, never prints the account, and uploads nothing to GitHub. The signature carries the
certificate holder's legal name, public once attached. Then attach the zip to the release by hand
(`gh release upload v<version> dist-screen-helper/noyau-screen-helper-macos.zip`).

## Alerts

The helper can tell the person that something waits for them, with no screen permission (`helper-client.js`, field `cmd`):

| `cmd` | Fields | Result |
|---|---|---|
| `notify` | `key`, `title`, `body`, `url`, `sound` | `{ ok: true }` once macOS took it, else `{ ok: false, reason: "denied" \| "notDetermined" \| "failed" }`. The same `key` replaces the earlier one. A click opens `url` (http or https only) and nothing else |
| `dismiss` | `key` | `{ ok: true }` |
| `idle` | | `{ ms }` since the person's last input, the helper's own excluded |
| `requestPermissions` | `only: "notifications"` | asks for notifications alone; without `only`, for the screen permissions too |
| `banner` | `name`, `waiting` | `waiting: true` says that the agent waits for the person; the banner stays click-through |

`permissions` also answers `notifications`: `authorized`, `denied`, `notDetermined` or `failed`. A helper built before these
answers `bad-request`.

`document` answers the reply of `readDocument()` of the Linux reader for the web page of the front window (`url`, `lines`,
`links`, `fields`, `tabs`, `isTruncated`, `hasGap`); `closeWindow {window}` closes a window Noyau opened and no other. Neither
has been tried in Safari, Firefox or Chrome yet. Until then `drivers/macos.js` marks every page it gives with `hasGap`
(`IS_DOCUMENT_READER_PROVEN`), so nothing is sent on its word.

## Updates and permissions

An app built on the Mac is signed ad hoc, so macOS ties its permissions to that exact build. A Noyau update never rebuilds it by itself:
Settings says a newer helper exists. Updating it loses the permissions; System Settings may still show the switch on, and
the app has to be removed from the list and allowed again. Noyau clears such entries itself (`tccutil reset`, this app
only) at install, update and removal, and before asking again for a permission a restarted helper still lacks. The icon is
not part of what triggers a rebuild: an installed app takes it at its next build. With a Developer ID signature the permissions would follow the
team and bundle id across updates (Apple's rule, not verified here).

## The "bypass the private window picker" dialog

Recent macOS versions also warn that the helper "is requesting to bypass the system private window picker and directly
access your screen and audio". Only the person answers it (Allow). Seen on macOS 26.1: it appeared at the first captures,
and captures went on while it was unanswered. Third parties report that it comes back about monthly; Apple states no
interval, nor what ignoring it does.

Signing and notarizing are not known to change it. Apple names two ways out: its entitlement
`com.apple.developer.persistent-content-capture` (made for remote desktop apps, requested with a
[form](https://developer.apple.com/contact/request/persistent-content-capture/), needs a provisioning profile; whether it is
granted for Developer ID distribution is not stated) or the system's own window picker, which an agent cannot use. A managed
Mac can suppress it with the MDM key `forceBypassScreenCaptureAlert`.

## Who it serves

The socket is `~/Library/Application Support/Noyau/screen-helper/helper.sock` (folder 0700, socket 0600). The app accepts a
connection only from the process launchd reports as the service `dev.noyau.server` of this user. It takes no argument and no
environment variable for this, because whoever starts it gets an application that holds its permissions. A server started by
hand (`noyau start`, `npm run dev`) is refused.

The service must also start Node with `--disable-sigusr1`. A LaunchAgent made before that option gets it added, every other
byte kept: by itself after an update when Noyau wrote the file, else on one click in the set-up. The old file is copied to
`<data>/backups/service/` and put back if the server does not answer (`platform/service-upgrade.js`).

## What this does not protect against

Agents run as the same macOS user as Noyau. The check keeps out a script that just opens the socket or starts the app. It is
not a boundary against an agent that sets out to get the screen:

- It can change Noyau's code or its LaunchAgent and restart the service, or replace the service `dev.noyau.server` with one of
  its own. Its program is then the one served.
- It can read the owner's access token in the data folder and act as the owner: turn screen control on for itself and approve
  its own cards. This does not depend on the helper.
- Node opens its debugger to any process of the user on `SIGUSR1`. The service is started with `--disable-sigusr1`, and the
  helper refuses a server started without it: after an update from an older Noyau run `noyau service install` once. Node
  older than 22.14 has no such option, so the helper does not serve it. `NODE_OPTIONS` set in launchd followed by a
  restart still reaches the server, as changing its LaunchAgent does.
- A native debugger attached to the running server might do the same, where macOS allows it (not checked).

Whoever is served can capture the whole screen, move the pointer, click, type, and read windows and fields. The helper itself
only refuses to type or click into the system's consent dialogs: the deny list, the cards, the password field rule and the
take-over are the server's. A real boundary needs agents under another user account, which Noyau only has on Linux.

The server's list of off-limits applications (terminals, password managers, launchers, Script Editor, Automator,
Shortcuts) lowers the risk and is not a boundary either: other applications run code too, such as an editor with a built-in
terminal.

There is one build, and it serves the service only: `build.sh` takes no compile option and the source has no switch for it.

## A display that sleeps

macOS reports the screen as locked as soon as the display sleeps, even when no password is asked. For an agent's action or
screenshot, never for someone who watches, the driver wakes the display once with `caffeinate -u` and reads the lock again for
up to 5 seconds; a screen that asks for a password stays refused, and nothing is typed. While the agent has the screen,
`caffeinate -d -w <server pid>` keeps the display on: it ends at Take back, done and Stop, and by itself if the server dies.

## Trying a checkout on a Mac

`scripts/macos-helper-test-build.mjs` (kept out of the public export) installs "Noyau Screen Helper Test.app", with its own
permissions, serving the launchd service named on its command line in place of `dev.noyau.server`. Whoever can create that
service is served: remove the test app after the test (`remove`). A server uses it with `NOYAU_MAC_HELPER_TEST=1`.

## State of the tests on a Mac

Seen on macOS 26.1 on 2026-12-27 through the separate helper, with real permissions: screenshots (screen and region),
clicks by place and by label, double and right click, drag, scroll, typing with accents on a French keyboard, a long paste
with the clipboard given back, reading windows, the default browser opened and a private window driven (Firefox), refusals
of Noyau's window and of the Dock. Earlier that day: the program holding the keyboard is named, real input takes the screen
back, Control+Option+Escape pauses the agent (its setting stays; “Let it continue” lifts it), revoking Accessibility stops it, removal leaves nothing. No permission
dialog was seen for Accessibility, and the app had to be dragged into the Screen Recording list: hence the card's buttons.

Seen later the same day: opening an application (also by its translated name), Terminal refused, minimized and hidden
windows, a window on another desktop, a save dialog, the file picker, Safari and Chrome (reading, clicking by name, private
windows), and the banner (a click goes through it, and it leaves with the session).

**Not tried yet:** a second screen, the banner in another language than English, the Settings card against a real helper, the
real service `dev.noyau.server`, Launchpad and Mission Control, the Passwords panel, 1Password, the selected row of System
Settings, the driver waking a sleeping display (by hand, `caffeinate -u -t 5` did on 2026-12-30).
