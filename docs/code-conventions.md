# Code conventions

Applies to `apps/server/`, `apps/web/src/`, `packages/shared/`, `scripts/`, `e2e/`, `test/`, `apps/runner/`. Existing code moves to these rules area by area; new code follows them now.

## Language

- Everything in code is English: identifiers, comments, test titles, log lines, error messages, docs next to code.
- English is the source language of the interface: `tr("Open the project")`. French, Spanish and German are translations in `apps/web/src/locales/*.json`; a missing key falls back to English.

## Naming

| Kind | Style | Example |
|---|---|---|
| Module constant | `UPPER_SNAKE_CASE` | `MAX_SESSIONS`, `DEFAULT_ENGINE` |
| Quantity with a unit | unit suffix | `IDLE_TIMEOUT_MS`, `maxSizeBytes`, `widthPx`, `ttlSeconds` |
| Local variable, parameter | `camelCase` | `sessionId` |
| Temporary value (scratch file, buffer) | `tmp` prefix | `tmpDir`, `tmpPath` |
| Boolean | `is` / `has` / `can` / `should` prefix | `isArchived`, `hasPassword` |
| Module-private helper or state | `_` prefix when exported for tests only, otherwise not exported | `_resetCacheForTests` |
| React component | `PascalCase`, one main component per file | `ProjectCard` |
| Event handler | `on` (prop) / `handle` (local) | `onSelect`, `handleSubmit` |
| File | `kebab-case` | `session-store.js` |

- No magic numbers: name them as constants with their unit.
- No abbreviations except well-known ones (`id`, `url`, `api`, `ui`).

## Structure

Modules, data flow and who may import what: [architecture.md](architecture.md) (checked by `npm run check:architecture`).

- `apps/server/routes/<area>.js`: HTTP handlers only (parse, check rights, call a service, reply).
- `apps/server/<area>/` or `apps/server/<area>-service.js`: business logic, no `req`/`res`.
- `apps/server/platform/`: OS, files, processes. `packages/shared/`: code used by server and client.
- `apps/web/src/views/<view>/`: one folder per view (component, styles, hooks). `apps/web/src/ui/`: reusable components. `apps/web/src/<area>/`: feature code.
- A script that is also imported starts with `if (isMainScript(import.meta.url))` (`scripts/main-script.mjs`). Lint refuses `process.argv[1]`: compared as it is, it ends the script without a word when it is called through a linked folder.
- One responsibility per file; split files above ~600 lines. `apps/server/index.js` and `apps/web/src/main.jsx` only wire things together.
- Order inside a file: imports, constants, types/helpers, main export, private helpers.

## Tests

- Write a test only if one sentence says what a person would lose without it, and no other test already sees that loss.
- Always cover accounts, secrets, sending, data, backup, updates, stopping agents and screen control, and any real bug that a person met.
- Change the existing test first: a new case of a known behaviour goes into the file that covers it, not into a new file or spec for each feature.
- No test for wording, style, layout, a constant, the demo or our own test tools: lint, types and `e2e/visual-pass.spec.mjs` see those. On screen: one path per view, one width, one theme; the phone only where it behaves differently.
- At most 1,500 unit tests, 100 specs and 5 minutes for a version; 5 s for a unit file, 60 s for a spec. At the limit, merge or remove one before adding one.

## Interface guards

Both run in the merge gate and in public CI. Existing violations sit in a versioned suppressions file; only new ones fail, and the file only shrinks.

### CSS tokens

- `npm run lint:css` (Stylelint, `stylelint.config.mjs`): no hex, named, `rgb()`/`hsl()`/`oklch()` colour and no `px` padding, margin, gap, height or radius outside `design/tokens.css` and the theme files. Use `--ny-*` tokens.
- After removing violations: `npx stylelint "apps/web/src/**/*.css" --suppress` rewrites `stylelint-suppressions.json` with the lower counts.

### Interface text

- `npm run lint:text` (ESLint `i18next/no-literal-string`, `eslint.text.config.mjs`, JSX only): visible text and `title`, `placeholder`, `aria-label`, `alt`, `label` attributes go through `tr()`. Product names, units, keys and code values are listed in `scripts/untranslated-words.mjs`.
- `node scripts/i18n-check.mjs` also follows strings that reach `tr()` through a variable or a label table (`tr(item.label)`): each must be a key or an English text of `en.json`.
- After translating suppressed strings: `npm run lint:text -- --prune-suppressions`.

## Quality

- No dead code: delete unused files, exports, CSS rules, locale keys, endpoints and flags (git keeps history).
- No duplication: reuse or extract one helper instead of copying logic.
- Keep functions short and flat: early returns, no deep nesting, no clever one-liners that hide intent.
- Memory: bound caches (size or TTL), clear timers, intervals and listeners on teardown, stream large files instead of reading them whole, avoid keeping full transcripts in memory.
- Performance: no sync file I/O on request paths; batch and debounce work triggered by events.
- Comments: explain a non-obvious *why* in one line; no comments that repeat the code, no commented-out code.
