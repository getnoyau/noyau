// SPDX-License-Identifier: AGPL-3.0-only
// Interface text guard (docs/code-conventions.md#interface-text): visible JSX text and text attributes go through tr().
// Existing violations sit in eslint-text-suppressions.json; only new ones fail. Shrink it with `npm run lint:text -- --prune-suppressions`.
import i18next from "eslint-plugin-i18next";
import { UNTRANSLATED } from "./scripts/untranslated-words.mjs";

// Older comments disable rules of plugins this config does not load; a rule that does nothing keeps them valid.
const NO_OP_PLUGIN = { rules: new Proxy({}, { get: () => ({ create: () => ({}) }) }) };

// Run as `npm run lint:text` (apps/web/src/**/*.jsx only); eslint.config.js holds the real-error rules of `npm run lint`.
export default [
  // Demo data is sample content, not interface text.
  { ignores: ["apps/web/src/demo/**", "**/*.test.*"] },
  {
    files: ["apps/web/src/**/*.jsx"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } },
    linterOptions: { reportUnusedDisableDirectives: "off" },
    plugins: { i18next, "react-hooks": NO_OP_PLUGIN, "@typescript-eslint": NO_OP_PLUGIN },
    rules: {
      "i18next/no-literal-string": ["error", {
        mode: "jsx-only",
        "jsx-attributes": { include: ["title", "placeholder", "aria-label", "aria-description", "alt", "label", "data-tip"] },
        words: { exclude: UNTRANSLATED },
        callees: { exclude: ["tr", "trKey", "trCount", "trPlural", "trEnglish", "t", "require", "addEventListener", "removeEventListener", "postMessage", "getElementById", "dispatch", "includes", "indexOf", "endsWith", "startsWith"] },
      }],
    },
  },
];
