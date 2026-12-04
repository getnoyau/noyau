# Maintainer guide

## Why pull requests are imported

`getnoyau/noyau` is published from the maintainers' source tree, which also holds private parts (hosted relay, internal tooling). Each publication replays the source commits onto public `main`, so a merge made with the GitHub button would be overwritten. Pull requests are therefore **imported** into the source tree, then published like any other change. The contributor stays the commit author.

## Triage

| Label group | Use |
|---|---|
| `bug`, `enhancement`, `documentation`, `question` | Type (set by the issue forms) |
| `area: *` | Part of the code (set automatically on PRs from changed paths) |
| `priority: high` / `medium` / `low` | Order of work; `high` = data loss, security, broken install |
| `status: needs triage` → `needs info` / `confirmed` / `in progress` / `blocked` | Lifecycle; `confirmed` = scope agreed, a PR is welcome |
| `status: merged` | Imported and published (set by the close workflow) |
| `size: XS`…`XL` | PR size (set by the PR checks) |
| `good first issue`, `help wanted` | Open to outside contributors |
| `duplicate`, `invalid`, `wontfix` | Closing reasons; always leave a one-line explanation |

Ideas go to Discussions until the scope is clear; questions in issues are moved to Discussions › Q&A.

## Reviewing

- Required before import: CI green, **PR rules**, **cla**, one maintainer approval (code owners).
- Ask for screenshots on any visible change and check them against [ui-guidelines.md](ui-guidelines.md).
- Prefer pushing small fixes to the contributor's branch ("Allow edits from maintainers") over long review rounds.
- Never press **Merge**, **Squash** or **Rebase** on GitHub (the `main` ruleset blocks it for everyone but admins).

## Importing a pull request

From a dedicated branch of the source tree:

```bash
git switch -c contrib/pr-123 main
node scripts/import-public-pr.mjs 123 --dry-run    # shows author, co-authors and message
node scripts/import-public-pr.mjs 123              # applies, runs npm test (and i18n-check), commits
```

The script:

1. refuses a closed or draft PR, a non-conventional title (fix it with `--title`), or a PR whose `cla` check is not green (`--skip-cla` only for trivial changes such as typos);
2. fetches the PR head and its merge base from the public repository and applies the diff with a three-way merge, so files that differ only by their SPDX line still apply; a conflict stops it before any commit;
3. runs `npm test`, plus `node scripts/i18n-check.mjs` when `apps/web/src/` changed (`--no-test` to skip);
4. commits with the PR author as **author** (`<id>+<login>@users.noreply.github.com`), other human committers as `Co-authored-by`, and a `Public-PR: #123` trailer. Bots and AI tools are never added as co-authors.

Then merge the branch into `main` (bump the version as for any change) and publish. The export keeps the contributor as author and the human `Co-authored-by` trailers. When the commit reaches public `main`, `.github/workflows/close-imported-prs.yml` comments on PR #123 with the commit link, adds `status: merged` and closes it.

Dependabot PRs follow the same path; their author is `dependabot[bot]`.

## Repository settings

- Ruleset **main**: pull request with one code-owner approval, required checks (`Tests (ubuntu-latest)`, `Tests (macos-latest)`, `Translations and build`, `PR rules`, `cla`), no force push, no deletion. Organization and repository admins bypass it so publication can push directly.
- Secret scanning and push protection are on; vulnerabilities arrive as private advisories.
- Shared community files for every repository of the organization (code of conduct, security policy, support, issue and PR templates) live in [getnoyau/.github](https://github.com/getnoyau/.github); a repository's own files take precedence.
