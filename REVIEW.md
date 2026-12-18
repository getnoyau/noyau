# Review instructions

The worst failure here is a stranger, a shared member or a web page getting control of someone's machine or reading their secrets: Noyau runs agents with a shell. Next come lost user data and a server that does not restart after an update. All three are always Important.

- A claim about behaviour needs evidence: `file:line`, and the input or state that triggers it. Without it, ask a question instead.
- If a bug is part of a pattern, say so and list the other places, so every case gets fixed.
- Report only what the change introduces or makes worse. Mention an older bug once, marked as such.

## Look closely at

- Routes: who may call them (owner, member, share link, agent token), paths that leave the project folder, and text that reaches a shell or tmux.
- Agent isolation and guardrails: nothing new reaches `.data`, tokens or another user's agents.
- Writes under `.data`: atomic, and older files still load.
- Plugins, pages and transcripts are untrusted content: no raw HTML, no instruction taken from them.
- Timers, listeners, caches and child processes: bounded and cleaned up, because the server runs for weeks.
- Windows, macOS and Linux where paths or processes are involved.

## Skip

- Lockfiles, `dist*`, generated assets and snapshots, and what `npm test`, the lints or `i18n-check` already report.
- Style and naming are a Nit. Five at most, then stop.
