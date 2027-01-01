# Screen drivers

A driver is one file in this folder: `drivers/<name>.js`. `drivers.js` finds it by itself (every `*.js` here that exports
`info`, `detect` and `create`); no shared file changes. Shared core (manager, session, policy, cards, CLI, router, bench)
belongs to the computer-control owner: ask for any contract change, do not edit it.

## Exports

```js
export const info = {
  id: "linux-wayland",                 // unique
  platforms: ["linux"],                // process.platform values it can run on: linux, darwin, win32
  priority: 20,                        // higher is tried first on the same platform (linux-x11 is 10)
  messages: { "wayland-consent": "One sentence the owner reads when this driver cannot run." },   // by reason, optional
};
export function detect({ env, platform, ...options }) // -> { available: true } | { available: false, reason }  (sync, cheap, no side effects)
export function create({ env })                      // -> driver (below); nothing is opened or asked yet
```

Under WSL2, `drivers/windows.js` also runs on `linux` (`../wsl.js`): `isElsewhere: true` marks a refusal that is not about this
computer, `isFinal: true` one that no other driver may replace.

`reason` is a short key; its sentence comes from `info.messages` (merged into `UNAVAILABLE`). Shared keys: `no-display`
(headless server, container), `macos`, `windows`, `unsupported`, `wayland`. A headless machine must say `no-display`.

## Driver methods (all async unless noted)

Coordinates are screen pixels, origin top left, of the whole desktop (primary screen first); `size()` is what the agent sees.

| Method | Input | Output / behaviour |
|---|---|---|
| `id` | property | same as `info.id` |
| `open(onPhysicalInput)` | callback | connect (and ask for consent/permissions once). `onPhysicalInput("key"\|"button"\|"motion")` reports the REAL mouse and keyboard, never the driver's own injected input; `onPhysicalInput("stop")` is Ctrl+Alt+Escape (Ctrl+Option+Esc on macOS) |
| `size()` | none | `{ widthPx, heightPx }` |
| `isLocked({ canWake? })` | `canWake: true` only for an agent's action or screenshot | boolean: the session is locked (the agent must never type its password). With `canWake`, a system that says "locked" for a display that only sleeps wakes it once and reads again (macOS); others ignore it |
| `capture(region?)` | `{x,y,width,height}` or none | `{ widthPx, heightPx, data }`, `data` = raw BGRA bytes (blue first, alpha ignored) `widthPx*heightPx*4` of the region (the core encodes PNG/JPEG) |
| `pointer()` | none | `{ x, y, mask }` current pointer; `mask` = modifier mask (X11 style: Control 4, Alt 8) or 0 |
| `move({x,y})` | point | move the pointer there, as a real move |
| `button(name, isDown, { isByPerson })` | `left\|middle\|right`, boolean | press or release at the current pointer; `isByPerson`: a signed-in person's own click, which on a Mac may reach a permission window |
| `wheel(direction)` | `up\|down` | one notch |
| `press(combo)` | `"Control+a"`, `"Enter"`, `"Alt+Left"`... (grammar in `keys.js` `parseCombo`) | press and release the chord |
| `type(text, beforeEach)` | string, optional async callback called before each character (the core uses it to stop typing into a password field) | type the text as keystrokes, any Unicode |
| `releaseAll()` | none | release every key and button this driver holds (always safe, called after every action) |
| `close()` | sync | disconnect and free everything |
| `windows()` | none | `[{ id, title, app, x, y, width, height, isActive, isMinimized?, takesKeyboard? }]` top-level windows in stacking order, the topmost first (the core looks for the one under a click; the active window is not always on top); `isMinimized: true` for one that is not on the screen (reduced, other workspace; macOS adds `isElsewhere: true` for another desktop); `takesKeyboard: true` only for one that surely has the keyboard without being the active window: over a window that is off limits, Escape may then close a log out dialog; `app` = process or WM class (the deny list reads it); add `appId` when `app` is a translated name (macOS: the bundle id) |
| `focusWindow(id)` | window id | boolean: raised and focused; `false` when the system refused or the window is gone (the core tells which) |
| `closeWindow(id)` (optional) | window id | asks this window to close and no other; `false` when it is gone. Only for a window that Noyau opened itself. X11 and macOS |
| `isAppRunning(app)` (optional) | an app of `findApps` | boolean; without it, or when it fails, Noyau never quits an app it opened |
| `personIdleMs()` (optional) | none | how long since the person touched the computer, not counting what Noyau posts. A tab has no id: copies of one page are closed only if nobody has touched the computer since the agent opened them, and what a gone agent left only then too; without this method neither is closed (`../tidy.js`). macOS |
| `windowAt({x,y})` (optional) | screen pixels | `{ id, title, app, appId? }` of the top-level window that the system itself would give a click there, listed by `windows()` or not; `null` when there is none; throws when unknown. For systems where a window on top can let clicks through (Windows: a see-through overlay). The core judges it as well as the first listed one |
| `settingsPanel(window)` (optional) | a window of a system settings app: the front one, or one a click would land on | the id of the panel shown, the same in every display language (GNOME: `privacy`), `null` when it cannot be read (the core then asks for the card), `undefined` when this app has no such id (the core falls back on panel names). `settings-panels.js` says which ids are sensitive. Windows has no page id: it gives the `<Category>_<Setting>` names of the page's controls, joined by a space, and a page with a category that is not on the list of harmless ones asks for the card |
| `powerChoice({ press? })` (optional) | the chord about to be pressed, if any | boolean: the system's own surface (never an application's window) offers to shut down, restart or log out, and the next click or key could choose it, Enter in a search included. `false` at once when no such surface is open; throws when one is open and cannot be read (the core then asks for the card). While a search still runs, wait for it (1 s at most), then answer `true`. Sleep, lock and switching user do not count. `press` is for a shortcut that the person's settings give to shutting down, restarting or logging out (GNOME): `true` too, since nothing shows before it; other drivers may ignore it. A command typed in a terminal or a Run box is not a choice on the screen. Known limit: inside one part of a typed text, a space can press a focused button and the letters right after it are not judged again. The core asks before each action that presses something before every Enter of a typed text, and before each part of the text (words, Tab, Enter) that follows an Enter, 300 ms after that Enter so that what it opened shows; only Escape alone passes, because it cancels, whatever page is below (over a window that is off limits, see `powerTakesKeyboard`) |
| `powerTakesKeyboard` (optional) | property | `true` when what `powerChoice()` reports always has the keyboard, whatever window `windows()` calls active (GNOME's shell grabs it). Over a window that is off limits, a terminal for example, Escape then passes when `powerChoice()` answers a plain `true`, and again 300 ms later (one that fades out has already given the keyboard back). Leave it out when a choice can stay on the screen without the keyboard (Windows): Escape would reach the terminal and stop the agent there |
| `isLauncherInFront` (optional) | property | `true` when the launcher opened by the Super (Windows) key alone becomes the active window of `windows()` (Windows: Start). The agent may then leave a settings page that asks for the card with that key, as it may everywhere with Alt+F4 |
| `asksPowerInWindows` (optional) | property | `true` when a desktop of this system can ask to log out in a window of its session manager: the core then looks at `windows()` for 20 s after each press of the agent, and closes such a dialog with Escape if the founder did not approve it |
| `shortcuts` (optional) | property | `{ selectAll, back, forward, reload, closeWindow }`: the chords that do this here, when they are not `Control+a`, `Alt+Left`, `Alt+Right`, `F5`, `Alt+F4` (macOS). `fileDialogHint` says what to type in the file dialog, and `info.keys` what an agent must know about the keys (shown by `status`) |
| `keepsOwnTerminalsOff` (optional) | property | `true` when a terminal stays off limits even if the agent opened it (macOS: it may hold grants the agent lacks); elsewhere the agent may use the terminals it started |
| `hearsPerson` (optional) | none | `true`: a value, not a method. Set it only when `onPhysicalInput` reports the person's mouse and keyboard all the time the screen is open. Without it, a card nobody answers is never ended for another agent |
| `banner(info)` (optional, sync) | `{ name }` or `null` | shows on the computer's own screen that `name` is controlling it, with the stop shortcut, in the language of the person's system; `null` takes it down. It takes no focus, lets clicks through, is in neither `windows()` nor `readPage()`, ends with the process, and never throws. The core shows it only while the agent is the one acting |
| `keepAwake(isOn)` (optional, sync) | boolean | keeps the display from going to sleep while the agent is the one acting, its plan approved in Supervised mode; ends with the process and with `close()`, and never throws |
| `paste(text)` (optional) | string | put the text on the clipboard, press the paste shortcut, give the person's clipboard back; the core uses it for long or non-ASCII text (typing it key by key loses or doubles characters) |
| `fieldValue()` (optional) | none | the text of the focused editable field, or `null` when nothing can say; the core reads it back after typing and retypes once through `paste` on a mismatch |
| `isPasswordFocused()` | none | boolean: the focused field is a password field (accessibility API) |
| `focusedField()` (optional, macOS) | none | `{ kind, sites }` of the focused field, or `null` when nothing is focused; never what it holds. `kind`: `line` (one line), `area` (several lines, an editor), `search`, `list`, `number`, `password`, `other`. A page that calls its own editor a one-line text box is given as `line`. `sites`: scheme, host and port of each document around the field, the closest first, so more than one means a frame; empty outside a page; another kind of document gives its scheme alone (`about:`). It fails when anything on the way up to the window cannot be read |
| `isPasswordAsked()` (optional) | none | boolean: the desktop itself asks for a password in a surface that `windows()` does not list (GNOME's shell, for the keyring). Where it is an ordinary window, name its program in `isPasswordPrompt` (`deny.js`) instead, never its title, which is translated. `true` wherever its focus is and also when the person shows the password in clear; it fails when the desktop does not say. The agent then does nothing on the screen and gets no picture; in the browser, the person is asked once and the agent waits |
| `isFieldProven()` (optional) | none | boolean: `focusedField()` was tried in the browser in front and told the kind of each field and the sites of its frames right. Without it no sign-in code is typed; with it, a field whose sites cannot be read gets nothing |

Optional (accessibility); a driver without them answers `undefined` and the core says "use screenshots":

| Method | Output |
|---|---|
| `readPage()` | the front window's accessibility tree: `{ url, title, text, controls: [{ tag, type, label, x, y, width, height, checked?, inMenu?, inBrowserList? }], note?, withoutPlaces?, isPartial?, unplaced?, hasOpenList? }`; `x,y` are the CENTRE of the control in screen pixels; `inMenu` marks an entry of a menu that is open, which wins over a button with the same text; give every control (up to 2000), the core shortens the list for the agent; `isPartial` says that some of the window did not answer: the core then clicks nothing by name, since the control that is meant may be the missing one. An application whose places are wrong (GTK 4) lists its controls in `text` as `[button] Save`, with `controls: []`, `withoutPlaces: true` and a `note` that sends the agent to the screenshot: a wrong place is worse than none. When only a part has no place (an open menu or popover under Wayland), its labels go in `unplaced`, and in `text`, with a `note`: the core refuses a click by one of those names, even when a control behind shows the same text. `hasOpenList` says that a list of the browser itself, outside the web page (earlier entries of a field, addresses), is open over the page: the core closes it with Escape before a click by name behind it, which would otherwise choose from it. Set it for browsers only (a mail program keeps a list beside a web document), and mark the entries of that list `inBrowserList`: those are clicked as they are. The page is that of the window the system calls active, or none: an application that hangs says nothing of itself, and the window behind it must not be read in its place |
| `chromeWindows()` | `[{ title, url, ... }]` every browser window of every process with the page address |
| `readDocument()` | the whole web page of the active window, in its own order, off-screen parts and repeated lines included: `{ url, title, lines: [{ text, kind, box? }], links: [{ label, href }], fields: [{ label, isFilled }], tabs, isTruncated, hasGap, note? }`. `kind` is `text`, `link`, `button`, `field` or another control: what a person wrote is never a `button`. `box` (`{ x, y, width, height }`, top left corner, screen pixels) is given for a `button` that shows, and only then: it is where the core clicks. `url` is what the browser says, never the page. A `href` is whole and absolute, `""` when there is none. `isFilled` is `null` when nobody can know, and what a field holds is never told. `isTruncated`: only the end is missing; `hasGap`: something is missing anywhere. A list that changed while it was read is a hole. A link, button or entry around a box a person can write in is read part by part: the browser names it with what they wrote. Two limits: a name taken from a box elsewhere in the page (`aria-labelledby`) is not covered, and `readPage()` can still give such names. On Linux, checking again that nothing moved doubles the time of a reading, accepted for now: about 80 ms for a post, 0.5 s for 300 comments, 1.8 s for 1,000, 4.6 s for 2,000 (before: 70 ms, 0.3 s, 1 s, 2.4 s). `isReadGapped`: for a reader that sets `hasGap` on every page because it is not proven for sending, what it really missed (used to close a tab only). `dialogs`: how many windows the page has open over itself; their lines and fields have `inDialog: true`, and those fields a `box` while they show. Leave `dialogs` out when the computer cannot tell: answers that are written in such a window (Threads) then wait for a person. `tabs`: how many tabs the window shows, `null` when unknown. For a text that must be read to its end (somebody's comment). Without it, such texts wait for a person. `../page-contract/` checks all of this in a real browser with made-up pages (over http at `site.plain` for a browser that takes no option, with `address` in the check): a new driver adds its file there, and nothing is sent on its word before it passes. Linux; the Mac with the helper that has it |
| `readPageOf(title)` | `readPage()` of the browser window with exactly this title, front or not |
| `readValueAt({x,y})` | the text value of the control at that point, in the window on top there only; `""` when a part of it did not answer: the value may go to the vault |

Any app, not only browsers: `readPage()` must work for the front window of any application that exposes accessibility.

## The active window

`windows()` must tell which window has the keyboard, exactly one with `isActive: true`, whatever it is: a dialog, a tool window, a
panel, a window without a title or a taskbar entry. When the system names one that the list would leave out (the desktop, the
taskbar), add it; when it names one that cannot be read, throw. No active window at all means that the system says nobody has the
keyboard: return the list without one, so that the agent can still pick a window to focus, and never change the focus from
`windows()`. The core then has no front window to judge: where keys would be lost or land in whatever opens next (Windows),
`press`, `type` and `paste` must throw and ask for a window to be focused first. Leave out only what no click can reach.

## Shutting down, restarting, logging out on X11

GNOME draws these choices itself: `gnome-power.py` reads them from the shell's accessibility tree, with the names of its own
translations (checked on GNOME 46 in English and French); any dialog of the shell counts. The other desktops ask in a window,
known by its program in `power-choices.js`: seen on XFCE, LXQt, MATE and Cinnamon; KDE's name (`ksmserver`) is not tested.
Those of XFCE and LXQt bypass the window manager and take the keyboard: `windows()` adds such windows of a session manager itself.
Limit: the menu entry that opens such a window is not seen, and the dialog can confirm by itself: after 60 s on MATE
(`logout-timeout`), on Cinnamon only when its `quit-delay-toggle` is on (off by default). Every input but Escape is refused there,
and a dialog that the agent's own press opened without approval is closed by the core (`power-guard.js`).
Limits: "opened by the agent" means new within 20 s of its last press, without a person at the mouse or the keyboard, not a proof
of cause; and when the window manager refuses to bring the dialog to the front, Escape goes to the window that has the keyboard
(XFCE needs it: its dialog can have the keyboard without being the active window). The agent's own Escape is refused when that
window is off limits, unless the dialog has `takesKeyboard`; the refusal gives the dialog's id to focus first.

## Window titles

`windows()` must give each title in full and as the system shows it, in the display language: no translation, no shortening.
The core searches it for payment and account deletion pages and asks the founder for a card there, whatever the agent
declared. `title-kinds.js` holds the words, in English, French, German, Spanish, Italian, Portuguese and Dutch (the same
languages as the panel names in `settings-panels.js`); a new language goes in both files, with its line in both tests. It is
only a net: a title in another language, or one that does not name the page, is not caught, so the agent must still declare
`--intent`.

## The screen banner: where it was tried

The banner that says which agent is controlling the computer has been tried in these places only:

- Linux: Wayland, on a headless GNOME Shell 50.1. Not tried: other GNOME versions, a physical display, two monitors, X11.
- macOS: one Mac with one screen. Not tried: a second screen, the banner in another language than English.
- Windows: tried on one Windows 11 virtual machine, with Noyau installed on Windows itself. With the standard WSL2 install it
  has not been seen on screen yet (see "Windows from a WSL install" below).

## Shutting down, restarting, signing out on Windows

Checked on Windows 11 build 26200 in English only; other languages and builds are not tested. Windows gives these menu entries
no id, so the window that shows them, its program and what it contains decide, never a translated name.

- Asks for the card: the "Shut Down Windows" dialog, the power list and the account menu of Start, Win+X.
- Asks although nothing there shuts down: every other entry of Win+X, the other small menus of Start (right click on an app), the
  right-click menu of the taskbar. Nothing tells them apart for certain. Empty, unreadable or unknown contents ask too.
- Does not ask: File Explorer's own menus (right click, New, Sort, View, See more, tabs, address bar), drawn in another kind of
  window, and tooltips.
- Not covered: the results of the search in Start cannot be read, so Enter there does not ask. The first result for "shut down",
  "shutdown", "restart", "reboot", "sign out" and "log off" was a web search or a page of Settings, never the action itself.

## Known limits on macOS

- Needs macOS 14 and the helper application, installed from Settings; off until the owner turns computer control on, like
  everywhere. `NOYAU_MAC_SCREEN=0` takes it away (tests). The helper only serves Noyau installed as a service.
- `windows()` lists minimized windows and those of hidden applications (`isMinimized`), and, best effort, titled windows of
  other Spaces: macOS has no public API for Spaces, so `focus` activates the application, which goes there unless the person
  turned that off (Desktop & Dock > "When switching to an application, switch to a Space with open windows").
- Several screens are one desktop at the main screen's scale; a screen left of or above the main one has its own place in
  it, and areas no screen covers are black. Not tried with a second screen yet.
- Spotlight, Alfred, Raycast, the Dock and the list of applications (Launchpad) are off limits by bundle id (`deny.js`): what
  they run, no window rule sees. The agent uses `focus`, `open` (web addresses) and `open-app`, which judges the application
  found, by bundle id and names, and refuses AppleScript applets and script bundles. Escape alone closes a launcher.
  Script Editor, Automator and Shortcuts run commands: off limits too, with the terminals' message.
- This list lowers the risk, it is not a boundary: other applications run code as well (an editor with a built-in
  terminal, a browser's developer tools), and an application opened from the Finder, the Apple menu or a shortcut is only
  judged by its own window. Unlike elsewhere, a terminal the agent opened that way stays off limits.
- Shutting down, restarting and logging out: the card is asked for an open Apple menu (any of its entries), for a window of
  `loginwindow` and for Command+Shift+Q. Results typed into Spotlight are not read.
- Screen Recording and Accessibility belong to "Noyau Screen Helper.app" alone, never to the server or its agents:
  `docs/macos-screen-helper.md`, which also says what that does not protect against.
- Without Input Monitoring the person is seen by polling: a key or click in the 150 ms around one of the agent's is missed.
- System consent dialogs are never typed or clicked into (`consentPrograms` in `macos/helper.swift`). macOS shows one for
  screen recording again from time to time, over the person's work.

## Windows from a WSL install: what only a real PC can prove

Tried on one Windows 11 virtual machine (UAC on, one screen, English). To check with someone who has a PC, in this order:

1. Restart, sign in, open nothing: computer control sees the screen.
2. The banner naming the agent shows while it acts, and goes on Stop. Never seen on screen from a WSL install.
3. An agent opens a web page: the default browser shows it. In the virtual machine no default browser was set and no page
   opened; Windows answers "done" either way.
4. `Ctrl+Alt+Esc` stops while a normal window, then a window run as administrator, is in front.
5. A UAC prompt appears: the agent is refused and waits.
6. Lock (`Win+L`), then unlock.
7. A notification shows and its button opens Noyau.
8. Two monitors, then a display scale of 150 %: clicks land where the screenshot says.
9. Remote Desktop, and switching to another Windows user.
10. Windows in another language than English.
11. Sleep and resume.

## Errors

Throw `Error` with a message the agent can act on, one sentence. Never throw for "nothing there" (return `[]`, `null`, `false`).
`windows()`, `isLocked()` and `isPasswordFocused()` guard the person: when one of them could not find out (timeout, helper gone),
it must throw, never answer `[]` or `false`. The core then refuses the action; a wrong "nothing there" would skip its rules.
The agent then reads a general sentence (wait and try again). When it must do something else, set `isForAgent: true` on the
error and write the message for it: it passes unchanged ("The screen sharing was stopped ...: do not start it again, run ask").
Permission or consent missing: throw at `open()` with what the owner must click (the core shows it as the card text).

## What the bench expects (`scripts/computer-bench/`)

- `scripts/computer-bench/run-bench-chunked.sh` runs on a throwaway desktop of the OS; a driver passes when every scenario
  reaches its final check 9 times out of 10: two Chrome windows (target in the second), no Chrome running, native select
  and custom dropdown, multi-step form, vault sign-in with the approval card, captcha hand-off (exactly one ask).
- Real input only (the bench's fake founder uses `move`/`button` through the same driver); a driver that cannot tell its own
  input from the user's makes the take-over tests fail.
- `windows()` and `focusWindow()` must see windows of several processes (two Chrome processes), `readPage()` must expose
  Chrome's page (Chrome is started with accessibility on).
- Unit tests next to the driver (`drivers/<name>.test.js`, no display needed where possible); the shared contract check is
  `xvfb.test.js` in the folder above (a real session: use it as a template).

## The person's press-drag-release

A person who drags on the live view (a slider captcha, a drag handle) reaches the driver as `move(point)`, `button("left", true)`,
many `move(point)` along the path, `button("left", false)`; the core never calls `releaseAll()` while that drag is held, so a
driver must keep the button down across calls until `button(.., false)` or `releaseAll()`. Moves while a button is held must
generate real drag motion (X11: XTEST motion with the button down; Wayland: `NotifyPointerMotionAbsolute` with the button
pressed; macOS: `leftMouseDragged` events; Windows: `SendInput` moves with the button down). It is the person acting, never
the agent: the core refuses these actions from the agent.
