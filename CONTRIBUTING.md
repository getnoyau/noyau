# Contributing to Noyau

Thanks for your interest. Bug reports, fixes and focused features are welcome.

## Before you start

- For anything bigger than a small fix, open an issue first to agree on the approach.
- Noyau is released under [AGPL-3.0-only](LICENSE) and is also offered under a [commercial license](COMMERCIAL.md). To make that possible, every contributor signs the [Contributor License Agreement](CLA.md) once: a bot asks you on your first pull request. You keep the copyright on your work.
- If you contribute for your employer, ask them to sign the entity version first (see [CLA.md](CLA.md#5-contributing-for-an-employer)).
- The name and logo of Noyau are covered by the [trademark policy](TRADEMARK.md): forks are welcome under another name.

## Setup

```bash
git clone https://github.com/gniax/noyau.git
cd noyau
npm ci --include=dev
npm run dev
```

The app runs on <http://localhost:4242>. Use `PORT` and `NOYAU_DATA_DIR` to run a test instance next to your real one without touching its data.

## Pull requests

- One topic per pull request, with a short description of the why.
- `npm test` and `npm run build` must pass; add or update tests for behaviour you change (`node --test` next to the service, Playwright specs in `e2e/` for the interface).
- Bump the SemVer version in `package.json` and `package-lock.json`.
- Prefer new small files over growing `server/index.js` or `src/main.jsx`; keep only short hooks there.
- Interface text is written in French with its English translation in `src/locales/en.json`.
- Comments explain a non-obvious why, in one line.
- Source files start with a license line, `// SPDX-License-Identifier: AGPL-3.0-only` (or `/* … */` in CSS, `#` in shell scripts); add it to new files.

## Never commit

- Secrets of any kind (API keys, tokens, certificates, `.env` files), even in tests: build fake values so scanners cannot mistake them for real ones.
- Runtime data (`.data/`), databases, logs, build output (`dist/`) or personal information.

## Security

Please report vulnerabilities privately through GitHub security advisories on the repository rather than in a public issue.
