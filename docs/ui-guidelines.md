# UI guidelines

Noyau aims for a calm, dense, professional interface. Every visible change follows these rules.

## Tokens only

- Colours, spacing, radii, fonts, shadows and durations come from the `--ny-*` tokens in `apps/web/src/design/tokens.css` (`--ny-space-*`, `--ny-radius-*`, `--ny-text-*`, `--ny-accent`, `--ny-border`, …). No hard-coded values; reviewers grep for them.
- One accent colour (the Noyau green) for actions and focus. No decorative gradients, multicolour badges or animated backgrounds.
- At most three surface levels; separate areas with thin borders rather than grey fills.
- Errors and warnings use tinted surfaces (`--ny-error-surface`, …) with text in the semantic colour, never solid red blocks.

## Layout

- Light and dark themes are equally finished; check both.
- Desktop and phone are separate layouts, not a shrunken desktop: bottom sheets and a bottom bar on phone, input kept above the keyboard, touch targets of at least 44 px.
- Rows keep one height and one inner padding per list; nothing overflows or truncates without an ellipsis and a tooltip.
- Agent replies are plain text on the canvas; only the user's messages have a surface.
- Actions in headers are icon buttons with a tooltip and an accessible label.
- Every reachable action is also reachable from the command palette (Ctrl+K) when it makes sense.

## Motion and states

- Transitions of 120–180 ms using `--ny-duration` / `--ny-ease`; honour `prefers-reduced-motion`.
- Loading, empty and error states are designed, not raw text.

## Checking your change

- Add `auditUi` from `e2e/ui-audit.mjs` to the Playwright spec of the view; it reports misalignments, uneven heights, overflows, unstyled buttons and small touch targets.
- Attach before/after screenshots to the PR: light and dark, 1440 px and 390 px wide, taken in demo mode (`?demo=1`, or `?demo=heavy` for long names and full lists).
