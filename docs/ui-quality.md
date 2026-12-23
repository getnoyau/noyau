# UI quality checks

| Check | Command | Runs in | Update after an accepted change |
|---|---|---|---|
| CSS tokens | `npm run lint:css` | `npm test`, CI | `npx stylelint "apps/web/src/**/*.css" --suppress` |
| Interface text | `npm run lint:text` | `npm test`, CI | `npm run lint:text -- --prune-suppressions` |
| Indirect `tr()` texts | `node scripts/i18n-check.mjs` | CI | Add the text to `en.json` |
| Viewport matrix | `npx playwright test e2e/ui-matrix.spec.mjs` | test machine | `UI_MATRIX_UPDATE=1 …` |
| Visual regression | `npx playwright test e2e/ui-visual.spec.mjs` | test machine | `… --update-snapshots` |
| Pseudo-locale report | `UI_PSEUDO=1 npx playwright test e2e/pseudo-locale.spec.mjs` | on demand | Report only |

Rules behind the lints: `docs/code-conventions.md#interface-guards`. Run Playwright suites on the test machine (skill `noyau-integrate`) with `PW_PORT` set (4500-4599), never on the live server.

## Viewport matrix

- Every demo view (`e2e/helpers/demo-views.mjs` `DEMO_VIEWS`) at 320, 390, 768, 1024, 1280 and 1440 px, and every Settings and Administration section at 390, 768, 1024 and 1440 px, dark and light.
- Each page goes through `auditUi(page, { anatomy: true })`. Phone widths get a touch device, so touch-only styles apply.
- Known findings: `e2e/ui-matrix-known/<view>-<theme>.json` (`{ width: [finding] }`). A finding not listed there, or a page error, fails.
- Fixed a finding: rerun with `UI_MATRIX_UPDATE=1` so the file shrinks, and commit it. Never add a finding to make a new view pass: fix it.
- A new view or section: add it to `DEMO_VIEWS` (sections are read from `apps/web/src/shell/settings-sections.jsx`).

## Visual regression

- Every demo view at 390 and 1280 px, dark and light, with a fixed clock. Clocks, avatars, canvases and live usage are masked (`MASKED` in the spec, or `data-visual-mask` on an element).
- Baselines: `e2e/ui-visual.spec.mjs-snapshots/`, made on the test machine only (fonts and rendering differ between machines).
- Intended change: on the test machine, `npx playwright test e2e/ui-visual.spec.mjs --update-snapshots -g "<view>"`, look at the new PNG, commit it with the change.
- Unexpected diff: open `.data/e2e-results/**/…-diff.png`.

## Pseudo-locale (en-XA)

- `?lang=en-XA` shows every catalog text accented, padded by about 35 % and wrapped in `⟦ ⟧`; it is never stored.
- Plain ASCII on screen was not translated; text cut or a broken row shows what a longer language breaks.
- `UI_PSEUDO=1 npx playwright test e2e/pseudo-locale.spec.mjs` writes `.data/pseudo-locale/untranslated.json` (plain texts per view and width) and `.data/pseudo-locale/sheet.png` (contact sheet). Demo data (agent names, messages) shows up in the list too.
