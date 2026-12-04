# Maintainer guide

## Development model (public-first)

`getnoyau/noyau` is the primary development repository for Noyau. Pull requests are reviewed and merged directly on GitHub once required checks and CLA pass.

Hosted services and private operations (such as the hosted Noyau Connect relay and internal backups) live in a separate private repository and never enter `getnoyau/noyau`.

## Public hygiene & anti-leak guardrails

- Run `git config core.hooksPath .githooks` in your local clone to activate the `pre-commit` and `commit-msg` hooks (`scripts/check-public-hygiene.mjs`).
- `test/public-hygiene.test.js` runs in `npm test` and CI to block forbidden files (`.env*`, private keys, `.data/`), secret tokens, and hardcoded personal home paths.
- Maintainers can keep an optional local-only blocklist at `~/.config/noyau/leak-blocklist.json` (never committed) so private hostnames, IPs, or personal project names are rejected before commit.

## Triage

| Label group | Use |
|---|---|
| `bug`, `enhancement`, `documentation`, `question` | Type (set by the issue forms) |
| `area: *` | Part of the code (set automatically on PRs from changed paths) |
| `priority: high` / `medium` / `low` | Order of work; `high` = data loss, security, broken install |
| `status: needs triage` → `needs info` / `confirmed` / `in progress` / `blocked` | Lifecycle; `confirmed` = scope agreed, a PR is welcome |
| `size: XS`…`XL` | PR size (set by the PR checks) |
| `good first issue`, `help wanted` | Open to outside contributors |
| `duplicate`, `invalid`, `wontfix` | Closing reasons; always leave a one-line explanation |

Ideas go to Discussions until the scope is clear; questions in issues are moved to Discussions › Q&A.

## Reviewing

- Required before merge: CI green, **PR rules**, **cla**, one maintainer approval (code owners).
- Ask for screenshots on any visible change and check them against [ui-guidelines.md](ui-guidelines.md).
- Prefer pushing small fixes to the contributor's branch ("Allow edits from maintainers") over long review rounds.

## Repository settings

- Ruleset **main**: pull request with one code-owner approval, required checks (`Tests (ubuntu-latest)`, `Tests (macos-latest)`, `Translations and build`, `PR rules`, `cla`), no force push, no deletion.
- Secret scanning and push protection are on; vulnerabilities arrive as private advisories.
- Shared community files for every repository of the organization (code of conduct, security policy, support, issue and PR templates) live in [getnoyau/.github](https://github.com/getnoyau/.github); a repository's own files take precedence.
