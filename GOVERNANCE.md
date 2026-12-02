# Governance

Noyau follows a lead-maintainer model, suited to its size.

## Roles

| Role | Who | Can |
|---|---|---|
| Lead maintainer | Founder of the project | Sets direction and roadmap, has the final say, releases, owns the trademark and the CLA |
| Maintainers | [`@getnoyau/maintainers`](https://github.com/orgs/getnoyau/teams/maintainers) | Triage, review, import pull requests, moderate |
| Contributors | Anyone who opens an issue, a discussion or a PR | Propose and discuss |

Regular contributors with a record of good reviews and merged changes may be invited to become maintainers. Maintainers may use coding agents, including Noyau itself; a maintainer reviews and is accountable for every change that lands.

## Decisions

- Day-to-day changes: decided in the pull request by the reviewing maintainer.
- Larger changes (new feature area, dependency, data format, public API, licensing): proposed in an issue or a discussion, decided by the lead maintainer after comments. The decision and its reason are written in the issue.
- Security fixes: handled privately, see [SECURITY.md](SECURITY.md).

## How a pull request lands

1. CI, PR title, description and CLA checks pass.
2. A maintainer approves (code owners in [`.github/CODEOWNERS`](.github/CODEOWNERS)).
3. The maintainer imports the change into the source tree the public repository is published from. It lands on `main` with its author preserved and the PR is closed with a link to the commit. Details: [docs/maintainers.md](docs/maintainers.md).

## Releases

SemVer. Maintainers bump the version and publish signed tags and releases; release notes come from the Conventional Commit titles.

## Conduct

Everyone follows the [Code of Conduct](CODE_OF_CONDUCT.md); maintainers enforce it.
