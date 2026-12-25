# Noyau UI norms

Binding rules for every visible change. `docs/design-brief.md` sets the look; this file sets the structure. Components live in `apps/web/src/ui/` and are shown, in every size and state, in `e2e/ui-gallery.html`.

## Tokens only

| Property | Allowed values |
|---|---|
| Spacing (`padding`, `margin`, `gap`) | `--ny-space-1…8` (4, 8, 12, 16, 20, 24, 32 px; density changes them) |
| Control height | `--ny-control-sm` 28, `--ny-control-md` 32 (default), `--ny-control-lg` 40; `--ny-control-touch` 40 minimum under 760 px or with a coarse pointer |
| Radius | `--ny-radius-sm/md/lg/xl/pill` |
| Font size / weight | `--ny-text-2xs…2xl`, `--ny-weight-regular/medium/strong` |
| Colour | `--ny-*` semantic tokens; no hex, `rgb()` or named colour outside theme files |
| Motion | `--ny-duration` (160 ms) and `--ny-ease`, only in answer to an action |

- Raw px only for hairlines (1-2 px borders, outlines, insets), breakpoints and fixed glyph geometry (switch track, count badge).
- Controls side by side share one height token.
- One surface level: a card never sits inside another card.

## Components (new code uses these, never a bare `<button>` or `<input>`)

| Need | Component |
|---|---|
| Action | `Button` (`primary`, `secondary`, `ghost`, `danger`; `sm`, `md`, `lg`) |
| Icon-only action | `IconButton` (`label` required: aria-label and tooltip) |
| Text input with label, hint, error | `Field` + `TextInput` / `TextArea` |
| Search that filters a list | `SearchField` (Escape and a button clear it) |
| One of 5+ options | `Select` |
| On / off | `Switch` |
| Select rows of a table, "select all" | `Checkbox` (`mixed` when some rows are selected) |
| Count that changes while the user watches | `RollingNumber` |
| One of 2–4 options | `Segmented` (a value is always selected) |
| Switch between views of the same content | `Tabs` |
| Tag, filter, removable value | `Chip` |
| Surface grouping rows | `Card` |
| Message about the page or section | `Banner` (`info`, `success`, `warning`, `error`) |
| Nothing to show yet | `EmptyState` (one sentence + one action) |
| Page title and actions | `PageHeader` |
| Setting: label and help left, control right | `SettingsRow` |
| Loading | `Skeleton` (shaped like the content) |

Missing component: add it to `apps/web/src/ui/` and to the gallery in the same change, not a local copy.

## Page patterns

**Page header.** `PageHeader`: title, optional one-line description, actions on the right (wrap under the title on a phone). One title per page: never the same title in the top bar and an H1.

**Settings section.**
```
H2 title                                       [Primary action]
One-sentence description, always visible
┌ Card ──────────────────────────────────────────────────────────┐
│ Label                                               [Control]  │
│ One-line help                                                  │
├────────────────────────────────────────────────────────────────┤
│ … rows of 56–64 px, controls aligned on one right edge         │
└────────────────────────────────────────────────────────────────┘
H3 sub-group (when needed) → its own card
Danger zone last: red-bordered card, danger button right, confirmation
```
- At most one primary button per section, in the header on the right; full width under the description on a phone.
- On/off → `Switch`; 2–4 exclusive choices → `Segmented`; more → `Select`; independent options → one `Switch` row each (no checkbox grids).
- Rich lists (machines, accounts) keep the same header and use one card per item, rows inside, no nested card.
- Code: `<SettingsSection title description>` wraps rows in one card; `plain` lets the child draw its own single-level cards. A child puts its actions in the header with `<SectionActions>` (`shell/section-actions.jsx`), never in an intro card of its own. A form or list shown inside a card is a tinted well, not a bordered box.

**List / detail.** List on the left (about 320 px), detail on the right; under 760 px the list opens the detail as its own screen with a back button.

**Form.** Label above the field, help under the label, error under the field saying how to fix it. Never disable Save before the user tries; validate on submit and point at the field.

## States (every view ships all of them)

| State | Rule |
|---|---|
| Loading | `Skeleton` with the content's shape; already loaded data stays on screen while refreshing |
| Empty | `EmptyState`: what will appear here and the action that creates it |
| Error | `Banner tone="error"`: what happened and what to do; never a raw stack or status code alone |
| Long text | Labels ellipsize or wrap; nothing overflows its box (check the English and pseudo-locale texts) |
| Widths | 390, 768, 1024, 1440 px, dark and light, all pass `auditUi` |

## Words

- One verb per action across a flow: the button says "Link machine", the toast says "Machine linked".
- Buttons say what happens ("Save changes", not "OK"); sentence case; no trailing arrow or full stop.
- Every visible string goes through `tr()`: JSX text, `title`, `placeholder`, `aria-label`, `alt`, error and toast messages. English is the source; brand names (Noyau, Claude, Codex, GitHub, Telegram, MCP…) may stay literal.

## Checks before a visible change ships

1. Built from `apps/web/src/ui/` components; new ones added to the gallery.
2. `auditUi(page, { scope })` returns `[]` at 1280 and 390 px, dark and light (skill `ui-audit`).
3. Screenshots looked at: desktop, phone, open menu, empty, loading, error, long text.
4. No new hex, px spacing or radius outside the tokens in the diff.
