# Trying the app on a real phone

Five minutes of actions, on an iPhone and then on Android. The wait during the long lock does not count. On-screen texts are quoted in English; a phone set to French shows their translation.

## Before starting

- No signed build and no store upload without the founder's agreement.
- The Mac and the phone app run 0.398.0 or later.
- The Mac and the phone are on the same Wi-Fi, with the VPN off on the phone.
- Noyau starts with the Mac session (`noyau service status`) and dictation is installed.
- Create a trial agent on the Mac. Steps 2, 4 and 7 use only that agent: anywhere else, dictation and `pwd` arrive as real instructions to an agent at work.
- Android: uninstall nothing until we know where the installed app comes from and its notes and tasks have been sent. An update signed by another key would require uninstalling.
- Step 1 needs an app that is not linked yet. On a linked app, record it as "not tried".

## Steps

| # | Action | What you must see |
|---|---|---|
| 1 | Open the app, allow local network access, tap your Mac's line. On the Mac: Settings, My account, Connect a phone, type the last 3 digits. | "Allow this phone on your Noyau" with 6 digits, then the app is connected and shows the agents. |
| 2 | Open the trial agent, tap the microphone, allow it, say a sentence. | "Listening…", then your words. Stop dictation. |
| 3 | In the phone settings, deny Noyau the microphone, reopen the app, tap the microphone. | An error message, no listening, the app stays usable. Write down the exact text: it has not been checked. Allow access again. |
| 4 | Show the trial agent's terminal, open the keyboard, type `pwd` and Enter. | The command is sent and the agent's answer appears. |
| 5 | Leave the app open. On the Mac, restart only the server: `noyau service restart`. | "Noyau is not answering" may appear, then the app comes back on its own, without pairing again. |
| 6 | Switch the phone to mobile data (or another Wi-Fi), wait 20 s, come back. | Away: "Noyau is not answering" or "Server unreachable". Back: it reconnects on its own within 30 s. |
| 7 | On the trial agent, lock the phone for at least 30 minutes, unlock, type `pwd` again. | The app returns to the same screen and answers within 30 s. |

## Optional, at a chosen time

Restarting the Mac stops the work of all its agents. When the moment suits: restart it, open the session, leave the app open. It must come back on its own, without pairing again.

At no step may the screen say that the computer's identity changed ("This computer's identity has changed" or "identity changed"). If it does, stop and do not pair again before sending the screenshot.

## When a step fails

Always record the step number, the time to the minute, a screenshot, the phone model, its system version and the Noyau version.

| Step | Also record |
|---|---|
| 1 | The address shown on the Mac's line, the phone's message, and whether the request appeared on the Mac. |
| 2, 3 | The state of the microphone permission in the phone settings. |
| 4 | Whether the same agent's conversation still answers. |
| 5, optional | The output of `noyau doctor` and the Mac's IP address before and after. |
| 6 | The network left and joined, and how long you waited. |
| 7 | How long it stayed locked and the battery saver mode. |

Logs, with the recorded time:

| Where | How |
|---|---|
| Mac | `launchctl print gui/$(id -u)/dev.noyau.server \| grep "stdout path"` gives the file (`~/Library/Logs/noyau.log` on a standard install; an existing setup may differ) |
| iPhone, plugged into the Mac | Console app, select the iPhone, filter on the `App` process |
| Android, plugged in with USB debugging | `adb logcat -d -s Capacitor Capacitor/Plugin` |

Before sending a log extract, remove any token or pairing code.
