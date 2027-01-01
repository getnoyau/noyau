# UI quality checks

| Check | Command | Runs in | Update after an accepted change |
|---|---|---|---|
| CSS tokens | `npm run lint:css` | merge gate, CI | `npx stylelint "apps/web/src/**/*.css" --suppress` |
| Interface text | `npm run lint:text` | merge gate, CI | `npm run lint:text -- --prune-suppressions` |
| Indirect `tr()` texts | `node scripts/i18n-check.mjs` | CI | Add the text to `en.json` |
| Visual pass | `npx playwright test e2e/visual-pass.spec.mjs` | merge gate, CI | Fix the finding |

Rules behind the lints: `docs/code-conventions.md#interface-guards`. Run Playwright suites on the test machine (skill `noyau-integrate`) with `PW_PORT` set (4500-4599), never on the live server.

## Visual pass

- The main views once at 1280 px and once at 390 px (touch device), each in the dark and the light theme, then the phone's message field: empty, with text, and its `+` menu.
- Each page goes through `auditUi(page, { anatomy: true })`. A finding or a page error fails: fix it, there is no list of known ones.
- The pictures are in `.data/` (`shotPath`): look at them after a visible change.
- It is the only look at the whole app. Behaviour belongs to the other specs; a wide screen, a third theme or a longer language is checked by eye while building (skill `ui-build`).

## Pseudo-locale (en-XA)

- `?lang=en-XA` shows every catalog text accented, padded by about 35 % and wrapped in `⟦ ⟧`; it is never stored.
- Plain ASCII on screen was not translated; text cut or a broken row shows what a longer language breaks.
