# 0004 English is the source language

## Context
The project started in French and became open source for an international audience. Mixed languages in identifiers, logs and interface keys made the code harder to search and to contribute to.

## Decision
Everything in code is English: identifiers, comments, tests, logs, errors, commit messages. The interface is written in English (`tr("…")` or English-derived keys); French, Spanish and German live in `apps/web/src/locales/*.json`. Between releases new texts are English only; translations are added when a release is cut.

## Consequences
- A missing translation falls back to English, never to a key.
- Release time includes a translation pass (`scripts/i18n-check.mjs --release`).
- Some older docs and server messages are still French and move to English area by area.
