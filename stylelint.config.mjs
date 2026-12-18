// SPDX-License-Identifier: AGPL-3.0-only
// Design token guard (docs/code-conventions.md#css-tokens): colors, spacing, heights and radii come from --ny-* tokens.
// Token and theme files define those values and are skipped. Existing violations sit in stylelint-suppressions.json;
// only new ones fail. After a cleanup, refresh it with `npx stylelint "apps/web/src/**/*.css" --suppress`.
export default {
  ignoreFiles: ["apps/web/src/design/tokens.css", "apps/web/src/design/themes.css", "apps/web/src/design/theme-*.css", "apps/web/src/theme-*.css"],
  rules: {
    "color-no-hex": true,
    "color-named": "never",
    "function-disallowed-list": ["rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color"],
    "declaration-property-unit-disallowed-list": {
      "/^(padding|margin|gap|row-gap|column-gap)/": ["px"],
      "/^(height|min-height|max-height)$/": ["px"],
      "/radius$/": ["px"],
    },
  },
};
