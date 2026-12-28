# Computer control

An agent can use this computer's screen, mouse and keyboard when a browser is not enough: any app, file pickers, system dialogs and settings. It is off by default.

## Turn it on

- **For one agent**: in the agent's settings, turn on *Control this computer's screen*.
- **For a project**: in the project's settings, *Computer control* applies to every agent of the project. An agent's own setting wins.
- When an agent needs the screen and it is off, a card asks you: *Enable* or *Not now*.

## Two modes

| Mode | What happens |
|---|---|
| Supervised | The agent shows its plan and waits for your approval. Then every action shows for 3 seconds before it happens. |
| Autonomous | The agent runs the whole plan. Only captchas, codes, passwords and approval cards interrupt it. |

## You stay in control

- **Watch it live**: the agent's *Screen* panel shows the screen and the next action, on your computer or your phone.
- **Take the screen back**: move the mouse, or use *Take back*. The agent waits until you *Give back*.
- **Stop everything**: *Stop* in Noyau, or `Ctrl+Alt+Esc` on the computer. The agent cannot use the screen again until you turn it back on.
- **Always your call**: payments, deletions, public posts, sign-ins to an existing account, sensitive system settings, and shutting down, restarting or logging out wait for your approval. One approval allows one action. The agent never types into a password field.
- **History**: every click, key and window switch is listed in the agent's screen actions.

## Captchas, codes and sign-ins

When a step needs a person, a card shows the live window in Noyau, with a zoom on the part that matters. Solve it right there: your taps and typing go to the real window. Press *I solved it* and the agent carries on. It works from your phone too.

## Platforms

| System | Computer control |
|---|---|
| Linux, X11 session | Works |
| Linux, GNOME under Wayland | Works with Noyau's GNOME extension, version 6 or later |
| Linux, other Wayland desktops | Not supported: sign in to an X11 session |
| macOS 14 or newer | Works with the Noyau Screen Helper app |
| Windows, standard install (WSL2) | Does not control the Windows screen yet |

### macOS

macOS gives screen access to a separate application, Noyau Screen Helper, so that neither the server nor your agents' terminals hold it. Set it up in *Settings > Agent behaviour > Computer control*, which guides you step by step, or with `noyau screen-helper install`. Allow it **Accessibility** and **Screen Recording** in System Settings; **Input Monitoring** is recommended. When the release has no signed build of the helper, it is built on your Mac, which needs Xcode's command line tools. On macOS, the shortcut that stops everything is `Ctrl+Option+Esc`.

### Windows

The Windows installer runs Noyau inside WSL2, a Linux environment that cannot drive the Windows screen: this install does not control the Windows screen yet. A Windows screen driver exists; it has only been tried on its own, on one Windows 11 virtual machine.

### Shutting down, restarting and logging out on X11

An agent needs your approval to confirm these choices in GNOME, XFCE, LXQt, MATE and Cinnamon. KDE is not tested.

On MATE, the dialog confirms by itself after 60 seconds; Cinnamon does the same when its automatic countdown is turned on, which it is not by default. Noyau does not see the menu entry that opens it. When an agent opens it without your approval, Noyau closes it at once and tells the agent to ask you first. If you see this dialog and did not ask for it, press `Escape`.

### GNOME under Wayland

It needs the packages `python3-gi`, `gir1.2-atspi-2.0`, `gir1.2-gst-plugins-base-1.0` and `gstreamer1.0-pipewire` (names on Ubuntu and Debian).

1. On the computer whose screen the agents will use, run this command as the user of the desktop, without `sudo`:

   ```bash
   bash ~/.noyau/app/apps/server/screen-control/drivers/wayland/install-extension.sh
   ```

   If Noyau is installed in another folder, replace `~/.noyau/app` with it.
2. Log out and back in: GNOME loads a new extension at login only.
3. The first time an agent opens the screen, GNOME asks you to share it: accept.

Run the command again, then log out and back in, when Noyau says that the extension is too old. GNOME's own stop button in the top bar also ends computer control.

Using several monitors under Wayland is not proven yet: the agent sees and uses only one, the top left one of those you share. Applications installed as snaps have not been tested under Wayland yet.
