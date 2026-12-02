# LTS send audit

Branch `agent/lts-send`. Goal: sending, resending, send-now and queue flushing behave the same for every engine.

## Pipeline

| Step | Code | Notes |
|---|---|---|
| Type | `server/index.js` → `submitTextCommands` (`server/tmux.js`) | Claude/agy: literal keys; Codex/ACP: bracketed paste typed as keys; other engines: tmux buffer pasted with `paste-buffer -p -r` when multi-line |
| Confirm | `confirmSubmitted` / `stillInInput` (`server/submit-confirm.js`) | Up to 3 checks, Enter again if the text is still in the input |
| Auto-unstick | `shared/submit-watch.js` (client) → `unstickPlan` | 8 s after send, 2 attempts, retry 8 s after a `busy` answer |
| Send-now | client `handleForceSend` → force-submit branch | Escape, then Enter; retypes if the input is empty (`sendNowPlan`) |
| Queue | client queue flushed when `agentStatus` leaves `working` | Depends on `paneAgentState` reading busy/idle right |

## Per-engine matrix

| Engine | Fixtures | Detection (idle / busy / unsent / sent) | Resend | Send-now | Queue | Status |
|---|---|---|---|---|---|---|
| Claude | recorded 2.1.333 | OK | OK | OK | OK | Fixed: shell mode `!`, slash menu |
| Codex | recorded 0.172.0 | OK, incl. long-paste placeholder and text typed during a turn | OK | OK, retypes if gone | OK, `tab to queue message` now counts as busy | Fixed |
| Antigravity | recorded 1.5.20 (busy representative) | OK | OK | OK | OK | Fixed: quoted `>` line in multi-line input, bash-mode footer no longer read as working |
| Gemini | recorded 0.71.1, plus trust and sign-in screens | OK after fix: input framed by `▄▄▄`/`▀▀▀` bars, an indented `> ` line was taken as the prompt | OK | OK, retypes; blocked on sign-in | OK; held on sign-in | Verified on real CLI v0.71.1 (placeholder key) |
| OpenCode | recorded 1.19.6 | OK after fix: home-screen bar sits ~13 lines up, status line `Build · <model>` was read as input; `[Pasted ~N lines]` placeholder | OK | OK, retypes | OK | Verified on real CLI v1.19.6 (free model, no login) |
| Cursor | representative, plus recorded sign-in screens | idle/busy/unsent/sent unverified | n/a | blocked on sign-in | held on sign-in | Not reachable without login (v2026.11.30-6facbbb) |
| Grok | recorded 1.0.96, plus device sign-in screen | OK as it was | OK | OK, retypes; blocked on sign-in | OK | Verified on real CLI v1.0.96 (placeholder key, local endpoint) |
| Kiro | recorded 3.8.0, plus sign-in and trust screens | OK as it was | OK | OK, retypes; blocked on sign-in | OK | Verified on real CLI v3.8.0 (placeholder key; turn fails without model access) |
| Copilot | recorded 1.0.117, plus trust screen | OK after fix: busy `ctrl+c interrupt` was not seen as working | OK | OK, retypes; blocked on trust (Escape there exits) | OK | Verified on real CLI v1.0.117 (no login) |
| Pi | recorded 1.7.0, plus missing-key screen | OK after fix: busy spinner sits inside the top rule (`── ⠹ Working ───`), which broke both busy and the editor region | OK | OK, retypes; blocked without key | OK | Verified on real CLI v1.7.0 (local endpoint) |
| ACP bridge | representative (from `acp-bridge.mjs`) | OK, incl. `[+N lignes]` | OK | OK | OK | OK |

## Fixed

- **typedRecently vs 8 s auto-resend (real).** The server blocked `resend`/`delivered` for 15 s after typing, so the client's first auto attempt (8 s) nearly always got `busy`, wasting one of two attempts and ~8 s. Replaced by `SendLedger`: in flight only while the typing drain runs, plus 2.5 s (hard cap 120 s).
- **Wrong text resent.** Delegated and plan-mode messages type a different text than the pending item shows; auto-resend and send-now now use the typed text (`item.sent`).
- **Antigravity multi-line with a `> ` line.** The quoted line was taken as the prompt. The real prompt is now the one at column 0 (or right after a box edge).
- **Shell mode (`!`).** Claude, Codex and agy switch to shell mode and hide the `!`; detection now reads the shell prompt and ignores the leading `!`.
- **Glyphless editors** (OpenCode, Pi), boxed prompts (Gemini, Cursor, Copilot), ACP `[+N lignes]` placeholder.
- **Line CLIs** (Kiro, ACP) hide the prompt during a turn: the last prompt line followed by a spinner is history, not input.
- **Generic engines, multi-line.** Typed newlines submitted early on engines without a dedicated path; now one bracketed paste through a tmux buffer (chunks ≤ 3000 bytes, trailing `;` escaped).
- **Send-now on generic engines and Codex.** Escape may clear the input; the message is retyped before Enter when it is gone.
- **Busy detection.** Codex `tab to queue message`, Cursor `ctrl+c to stop`; agy `activated bash mode · esc to cancel` excluded.
- **Real-CLI pass (Gemini, OpenCode, Grok, Kiro, Copilot, Pi; Cursor sign-in only).** The representative fixtures were wrong for Gemini (input between half-block bars, not a `│ >` box), OpenCode (status line inside the `┃` block, bar far above the bottom on the home screen), Copilot (`ctrl+c interrupt`) and Pi (spinner inside the rule). Effects before the fix: an unsent message on OpenCode read as delivered, a multi-line message on Gemini read as delivered, Pi and Copilot turns read as idle so the queue could type into them.
- **Sign-in and trust screens.** Typing a message on them picked menu entries (Gemini trusted the folder then chose Google sign-in; Kiro started a device login), landed in Gemini's authorization-code field, or vanished (Pi without a key). `blockedScreen` (bottom 16 non-empty lines, generic engines only) now makes submit type nothing, send-now send no key, unstick answer `busy` and `confirmSubmit` report unconfirmed; the agent shows "Connexion requise" and the client queue holds.
- **Trust prompts at launch.** Gemini (`● 1. Trust folder`) and Copilot (`❯ 1. Yes`) draw their menu in a `│` box, so `resolveTrustPrompt` never accepted them and those agents stayed stuck at launch. Box edges and the `●` marker are now read; "1" verified on both CLIs.

## Tests

- `test/tui-send.test.js`: 68 tests; 5 per engine × 11 engines (idle, busy, unsent, multi-line unsent, sent) plus shell, slash, long paste, quota, text typed during a turn (Codex, Gemini, Grok, Pi, Copilot), 17 recorded sign-in/trust screens, trust auto-accept, `SendLedger`, `sendNowPlan`, `submitTextCommands`.
- Fixtures: `test/fixtures/tui/<engine>/*.txt`, sources in `manifest.json`. Recorded screens are sanitized (scratch paths, device codes, login URL challenges and ids).
- Full suite: 2085 tests, 0 failures.

## Open questions

- **Leading `!`.** In Claude, Codex and agy it runs the rest as a shell command. Kept native; decide whether Noyau should escape it (e.g. prefix a space) so `!important: …` reaches the model.
- **Leading `/`** opens Claude's command menu; Enter runs the highlighted command, not necessarily the typed text. Kept native.
- **agy Ctrl+C** does not clear the input (Ctrl+U does). Any path relying on Ctrl+C to clear agy input would merge texts.
- **Send-now on generic engines** sends Escape, which may cancel the running turn instead of steering it.
- **Cursor** stays representative past its sign-in screen: it needs an account, and a placeholder `CURSOR_API_KEY` exits with "The provided API key is invalid".
- **Kiro busy with typed text** was not recorded: without model access the turn ends in under a second.
- **Copilot without login** answered real prompts (anonymous tier). Its behaviour once signed in may differ.
- **Send-now on Copilot** during a turn sends Escape, which Copilot uses to cancel; on its trust screen Escape means "No" and exits (now blocked).
- **Side effect of recording:** the Claude, Codex and agy folder-trust prompts were accepted for a scratch workspace (saved in their configs); about five short prompts were sent. Real-CLI pass: all seven CLIs were installed in a scratch prefix with a scratch HOME (deleted afterwards), no account was used; Gemini, Grok and Kiro got placeholder keys, Grok and Pi a local fake endpoint, Gemini a local endpoint that never answers; OpenCode's free default model and Copilot's anonymous tier each received about three short prompts; Gemini opened (and was left at) a Google sign-in page in no browser, Kiro a device login that was never confirmed.
