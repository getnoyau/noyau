<!--
Read CONTRIBUTING.md first. One problem per PR.
Title: Conventional Commit in plain English, e.g. "fix(terminal): keep the cursor visible after a resize".
Larger changes need an issue labelled "status: confirmed" before the PR.
-->

## Problem

<!-- What is wrong or missing, in a sentence or two. -->

Closes #

## Change

<!-- How this PR solves it, and anything a reviewer should look at closely. -->

## Verification

<!-- How you checked it and what you saw. "Tests pass" alone is not evidence.
For visible changes: before/after screenshots, light and dark, desktop and phone (demo mode ?demo=1). -->

## Checklist

- [ ] `npm test` passes; tests added or updated for the changed behaviour
- [ ] Interface: `npm run build` succeeds, `auditUi` clean, screenshots attached, [UI guidelines](https://github.com/getnoyau/noyau/blob/main/docs/ui-guidelines.md) followed
- [ ] New interface text is in English (`node scripts/i18n-check.mjs`); other languages are filled at release time
- [ ] Docs updated if behaviour, configuration or CLI changed
- [ ] No secrets, personal data, `.data/` or build output committed
- [ ] I have read and signed the [CLA](https://github.com/getnoyau/noyau/blob/main/docs/legal/CLA.md) (the bot asks on your first PR)

<!-- If an agent did most of the work, name the model and tool here. -->
