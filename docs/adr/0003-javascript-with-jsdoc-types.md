# 0003 Plain JavaScript checked with JSDoc

## Context
The code base is JavaScript (ESM) run directly by Node and bundled by Vite for the web. 29 % of commits in the 30 days before this decision were fixes, many for errors a type checker or linter catches (undefined names, wrong option names).

## Decision
Keep `.js` files with no build step on the server. Files opt in to type checking with a leading `// @ts-check`; types come from inference and JSDoc. `npm run typecheck` checks only opted-in files; ESLint runs with real-error rules only. The most-imported server modules and all of `packages/shared` are opted in.

## Consequences
- No transpilation, source maps or `.d.ts` to maintain; stack traces point at the real files.
- Coverage grows file by file: a new or touched module should opt in.
- JSDoc is more verbose than TypeScript syntax for option objects; keep annotations at module boundaries.
