# Architecture decision records

Short records of decisions already in force. Format: context, decision, consequences. Add one when a choice would surprise a new contributor; supersede, never rewrite.

| # | Decision | Since |
|---|---|---|
| [0001](0001-agent-clis-in-tmux.md) | Run the vendors' agent CLIs in tmux, not our own agent loop | 2026-08 |
| [0002](0002-json-files-not-a-database.md) | State in JSON files with atomic writes, no database | 2026-08 |
| [0003](0003-javascript-with-jsdoc-types.md) | Plain JavaScript (ESM) checked with JSDoc, no TypeScript build | 2026-12 |
| [0004](0004-english-source-language.md) | English is the source language of code and interface | 2026-11 |
| [0005](0005-mobile-loads-the-server-ui.md) | Mobile apps load the server's signed web bundle | 2026-11 |
| [0006](0006-session-cookie-and-scoped-tokens.md) | HTTP-only session cookie for the web, scoped tokens for agents and native clients | 2026-11 |
| [0007](0007-sandboxed-member-agents.md) | Member agents run sandboxed under a separate user on Linux | 2026-11 |
| [0008](0008-connect-relay-end-to-end.md) | Remote access through a relay that only carries end-to-end encrypted frames | 2026-12 |
| [0009](0009-strict-sandbox-per-project.md) | Strict sandbox per project: no network but allowed hosts, through a gate in the server | 2026-12 |
| [0010](0010-agents-manage-catalogue-plugins.md) | Agents manage signed catalogue plugins if their owner allows it, and connect a service after an approval card | 2026-12 |
| [0011](0011-dictation-stays-on-parakeet.md) | Dictation stays on Parakeet: Whisper large-v3-turbo measured, about one point better, ten times slower, twice the memory | 2026-12 |
| [0012](0012-easy-address-one-name-authority.md) | `https://noyau.local` through a local authority limited to that one name, not a public certificate | 2026-12 |
