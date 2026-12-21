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
- **Take the screen back**: move the mouse or press a key, or use *Take back*. The agent waits until you *Give back*.
- **Stop everything**: *Stop* in Noyau, or `Ctrl+Alt+Esc` on the computer. The agent cannot use the screen again until you turn it back on.
- **Always your call**: payments, deletions, public posts, sign-ins to an existing account and sensitive system settings wait for your approval. One approval allows one action. The agent never types into a password field.
- **History**: every click, key and window switch is listed in the agent's screen actions.

## Captchas, codes and sign-ins

When a step needs a person, a card shows the live window in Noyau, with a zoom on the part that matters. Solve it right there: your taps and typing go to the real window. Press *I solved it* and the agent carries on. It works from your phone too.

## Platforms

Linux, in an X11 session. Under Wayland, sign in to an X11 session ("Ubuntu on Xorg") first. macOS and Windows are coming.
