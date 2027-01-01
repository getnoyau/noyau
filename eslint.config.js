// SPDX-License-Identifier: AGPL-3.0-only
// Real-error rules only (undefined names, unused code, hooks misuse, unreachable code). No style rules: formatting is not linted.
// Fast path for hooks and pre-commit: `node scripts/lint.mjs --changed` lints only the files changed against main.
import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";

// The core no-unused-vars does not see JSX: <Panel/> marks Panel (and a.b member roots) as used.
const jsxUsesVars = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const root = (name) => (name.type === "JSXMemberExpression" ? root(name.object) : name);
    return {
      JSXOpeningElement(node) {
        const name = root(node.name);
        if (name.type === "JSXIdentifier" && !/^[a-z]/.test(name.name)) context.sourceCode.markVariableAsUsed(name.name, node);
      },
    };
  },
};

// Started or imported? A plain comparison fails without a word through a linked folder, and import.meta.main does not exist in Node 22.
const MAIN_SCRIPT_MESSAGE = "Use isMainScript(import.meta.url) from scripts/main-script.mjs to know if a script was started, import.meta.filename for its path.";
const MAIN_SCRIPT_SELECTORS = [
  "MemberExpression[object.object.name='process'][object.property.name='argv'][property.value=1]",
  "VariableDeclarator[init.object.name='process'][init.property.name='argv'][id.elements.1.type]",
  "MemberExpression[object.type='MetaProperty'][property.name='main']",
];

const MAIN_SCRIPT_RULES = MAIN_SCRIPT_SELECTORS.map((selector) => ({ selector, message: MAIN_SCRIPT_MESSAGE }));

// React.lazy keeps a failed download until the page reloads, without a message or a second try.
const LAZY_RULES = ["CallExpression[callee.object.name='React'][callee.property.name='lazy']", "ImportDeclaration[source.value='react'] ImportSpecifier[imported.name='lazy']"]
  .map((selector) => ({ selector, message: "Use lazyPart or lazyComponent from apps/web/src/lazy-component.jsx: they say that a download failed and try again." }));

const ERROR_RULES = {
  ...js.configs.recommended.rules,
  "no-unused-vars": ["error", { args: "none", caughtErrors: "none", ignoreRestSiblings: true, varsIgnorePattern: "^(_|React$)" }],
  "local/jsx-uses-vars": "error",
  // Control characters in regexes are deliberate here (terminal escape sequences).
  "no-control-regex": "off",
  // Empty catch blocks are a documented pattern in this codebase (best-effort cleanup).
  "no-empty": ["error", { allowEmptyCatch: true }],
  "no-restricted-syntax": ["error", ...MAIN_SCRIPT_RULES],
  "no-useless-escape": "off",
  "no-regex-spaces": "off",
  // `(match || [, fallback])[1]` is a deliberate idiom here.
  "no-sparse-arrays": "off",
  // Non-breaking and thin spaces inside strings and regexes are deliberate (French typography, note formats).
  "no-irregular-whitespace": ["error", { skipStrings: true, skipRegExps: true, skipTemplates: true, skipComments: true }],
};

export default [
  {
    ignores: [
      "**/node_modules/**", ".data/**", "dist/**", "dist-*/**", ".dist*/**", "build/**", "coverage/**", "test-results/**",
      "android/**", "ios/**", "desktop/**", "x64/**", "server/**", "packages/plugin-kit/**",
      "apps/desktop/**", "apps/mobile/**", "apps/connect/**", "apps/site/**", "apps/chrome-extension/**", "relay/**",
      "**/*.min.js", "apps/web/public/**",
    ],
  },
  {
    files: ["**/*.{js,mjs,cjs,jsx}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.node, ...globals.es2024 },
    },
    linterOptions: { reportUnusedDisableDirectives: "off" },
    plugins: { local: { rules: { "jsx-uses-vars": jsxUsesVars } } },
    rules: ERROR_RULES,
  },
  {
    // The helper itself, and the runner: a signed bundle of three files that imports nothing else (apps/runner/protocol.mjs).
    files: ["scripts/main-script.mjs", "apps/runner/noyau-runner.mjs"],
    rules: { "no-restricted-syntax": "off" },
  },
  {
    files: ["**/*.cjs"],
    languageOptions: { sourceType: "commonjs" },
  },
  {
    // Browser code, and Node scripts whose callbacks run in a page (Playwright evaluate, page scripts).
    files: ["apps/web/src/**/*.{js,jsx}", "packages/shared/**/*.js", "e2e/**", "scripts/**", "infra/**", "examples/**", "apps/server/mission-browser/page-scripts.js", "apps/server/social-assets.js"],
    languageOptions: { globals: { ...globals.browser, ...globals.node, chrome: "readonly", __NOYAU_VERSION__: "readonly" } },
  },
  {
    files: ["apps/web/src/**/*.{js,jsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: { "react-hooks/rules-of-hooks": "error", "no-restricted-syntax": ["error", ...MAIN_SCRIPT_RULES, ...LAZY_RULES] },
  },
];
