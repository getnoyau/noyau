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
- One responsibility per file; split files above ~600 lines. `apps/server/index.js` and `apps/web/src/main.jsx` only wire things together.
- Order inside a file: imports, constants, types/helpers, main export, private helpers.

## Quality

- No dead code: delete unused files, exports, CSS rules, locale keys, endpoints and flags (git keeps history).
- No duplication: reuse or extract one helper instead of copying logic.
- Keep functions short and flat: early returns, no deep nesting, no clever one-liners that hide intent.
- Memory: bound caches (size or TTL), clear timers, intervals and listeners on teardown, stream large files instead of reading them whole, avoid keeping full transcripts in memory.
- Performance: no sync file I/O on request paths; batch and debounce work triggered by events.
- Comments: explain a non-obvious *why* in one line; no comments that repeat the code, no commented-out code.
