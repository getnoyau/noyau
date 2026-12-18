# Certified skills catalogue

Skills a project or an agent turns on in one click, for every engine. Nothing unsigned, unpinned or with a mismatched hash installs.

## Certification v1

| Rule | Where |
|---|---|
| Index signed with the release key (`ssh-keygen -Y sign`, namespace `noyau-skills`), verified against `RELEASE_SIGNING_KEY` | `apps/server/skills-certification.js` `verifyIndex` |
| Each entry pinned to a source commit (40-hex SHA), never a branch | `sources.json` `commit`; own skills: last commit touching their folder |
| Each file pinned to SHA-256 + size; one `contentHash` per entry | checked again on every install (`certified-skills.js` `fileData`) |
| License checked on the license file's text (Apache-2.0, MIT, BSD, ISC, CC-BY, CC0), file installed with the skill, `SOURCE.md` added | `licenseMatches`, `sourceNote` |
| Scripts statically reviewed: blocking rules keep an entry out (pipe to shell, wiping home/root, reading credentials, shell persistence, obfuscated exec, encoded blobs); notes (network, commands, package installs) are listed in the entry | `REVIEW_RULES` |

Index sources: `https://getnoyau.com/skills-catalog/index.json` (+ `.sig`, copied by `scripts/build-site.mjs`) and the copy shipped in `catalog/skills/`. The newest verified one wins; a tampered remote falls back to the bundled copy. Third-party files are downloaded from `raw.githubusercontent.com` at the pinned commit; our own from `catalog/skills/noyau/`.

## Adding or updating an entry

1. Edit `catalog/skills/sources.json` (new commit SHA for an upstream update; own skills under `catalog/skills/noyau/<id>/`, committed first).
2. `GITHUB_TOKEN=$(gh auth token) node scripts/skills-catalog.mjs build` — fails on an unpinned source, a wrong license text or a blocked script.
3. Read the `review.scripts` notes of changed entries in `index.json`.
4. `node scripts/skills-catalog.mjs sign` (release key), then `check --remote`.
5. Commit `index.json` and `index.json.sig`; the site deploy publishes them. `apps/server/certified-skills.test.js` checks the bundled copy.

## Seed (December 2026)

| Source | License | Skills |
|---|---|---|
| Noyau (generic versions of our repo skills) | MIT | brief-writer, mission-progress, flaky-triage, verify, review-rules |
| anthropics/skills `c82f95bc` | Apache-2.0 | frontend-design, webapp-testing, skill-creator, mcp-builder |
| obra/superpowers `522986da` | MIT | systematic-debugging, test-driven-development, verification-before-completion, writing-plans |

anthropics/skills document skills (docx, pdf, pptx, xlsx) are source-available, not open source: excluded.

## Engines

| | Project | Agent |
|---|---|---|
| Claude | `<project>/.claude/skills/<id>` | agent skills folder |
| Codex | `<project>/.agents/skills/<id>` | agent skills folder |
| Antigravity | `<project>/.agents/skills/<id>` | agent skills folder |

Turning a skill on for a project writes both folders. Gaps (per entry in `engines`): `allowed-tools` frontmatter is Claude-only; bundled scripts run through the engine's shell and may need Python or Node; Codex invokes skills as `$name`, Claude as `/name`, Antigravity by name in the prompt.

Installed copies carry `.noyau-certified.json` (id, content hash, commit). The catalogue flags an update when the signed index has another hash; turning it on again replaces it (the old copy goes to the skills trash). Turning it off moves every copy to the trash, restorable. A user skill with the same name is never replaced.

## Starter packs

`apps/server/starter-packs.js`, packs in the signed index (`packs`):

| Kind | Skills | Preset | Review |
|---|---|---|---|
| web-app, website | brief-writer, mission-progress, verify, review-rules, flaky-triage, frontend-design, webapp-testing, skill-creator | auto | main |
| mobile | same without webapp-testing | auto | main |
| api, scripts | brief-writer, mission-progress, verify, review-rules, skill-creator | auto | main |
| non-code | brief-writer, mission-progress, skill-creator | safe | suggest |

- `GET /api/projects/:id/starter-pack[?kind=]` → `{ kinds, suggested, pack: { skills, preset, review, stacks, finishRules }, hasReviewRules, installed }`; the kind is suggested from the project root (dependencies, `pubspec.yaml`, `go.mod`...).
- `POST /api/projects/:id/starter-pack` `{ skills, preset, review, rules: true, reviewRules: true }` → applies `guardrailPack` (finish rules from `detectProjectStack`) and turns the skills on. Owner only, never an agent or API token.
- `reviewRules: true` writes the signed `REVIEW.md` template of the `review-rules` skill at the project root, only when there is none. `@noyau` reviews read it (docs/git-providers.md).
- UI: project creation (after the project exists) and project settings.

## v2: community submissions (design only)

1. Pull request on a public `getnoyau/noyau-skills` repository adding `skills/<id>.json`: upstream repo, commit SHA, path, license SPDX, kinds, maintainer contact.
2. CI runs `skills-catalog.mjs build` on the entry without executing any skill file: pin, license text, static review, size limits. Results posted on the PR.
3. A maintainer reads the skill and the review notes; two approvals for entries with scripts.
4. Merge triggers a signing job (key held in CI secrets, separate namespace `noyau-skills-community`), so first-party and community trust can be shown apart ("Certified" vs "Community, reviewed").
5. Updates: a new PR with the new commit; Noyau shows the update notice. Revocation: entry removed from the signed index; Noyau flags installed copies as "no longer certified" and offers to turn them off.
6. Abuse: reports from the catalogue open an issue; a revoked maintainer's entries are all re-reviewed.
