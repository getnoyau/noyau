// SPDX-License-Identifier: AGPL-3.0-only
// Text shown as is in every language: product names, keys, units, code values and symbols (full-match patterns).
// Shared by the interface text lint (eslint.text.config.mjs) and the indirect tr() check (scripts/i18n-indirect.mjs).
const NAMES = [
  "Noyau( Connect)?", "Claude( Code)?", "Codex", "Antigravity", "Gemini( CLI)?", "OpenCode", "Ollama", "OpenAI", "Anthropic", "Cline", "Aider",
  "GitHub", "GitLab", "Git", "Linear", "Jira", "Telegram", "Google( Drive)?", "Notion", "OneNote", "Obsidian", "Bitwarden", "Chrome", "Safari", "Firefox",
  "Docker", "Linux", "macOS", "Windows", "iOS", "Android", "iPhone", "iPad", "Face ID", "Touch ID", "WireGuard", "Tailscale", "Stripe", "Blender", "Unity", "Xcode",
  "MCP", "APIs?", "ACP", "SSH", "URL", "JSON", "CSV", "PDF", "Markdown", "Ctrl", "Cmd", "Shift", "Alt", "Esc", "Enter", "Tab",
];

export const UNTRANSLATED = [
  // The lint plugin's own defaults (it replaces them with this list): symbols and digits, UPPER_CASE constants, emoji.
  "[0-9!-/:-@[-`{-~]+", "[A-Z_-]+", /^\p{Emoji}+$/u,
  ...NAMES,
  // A product with the file or command it reads: "Codex (~/.codex/config.toml)".
  `(${NAMES.join("|")}) \\([^)]*\\)`,
  "\\d+(\\.\\d+)?\\s?(px|ms|s|min|h|KB|MB|GB|TB|%|x|×)",
  "https?://\\S*", "(Ctrl|Cmd|Shift|Alt|⌘|⌥)( ?\\+? ?\\S+)+",
  // Code values that only look like text: lowercase identifiers ("edit", "2-digit", "publicUrl").
  "[a-z0-9]+([-_.][a-z0-9]+)*", "[a-z]+[A-Za-z0-9]*",
  // No letter at all: symbols, arrows, separators ("·", "—", "→").
  /^[^\p{L}]*$/u,
];

const PATTERNS = UNTRANSLATED.map((pattern) => pattern instanceof RegExp ? pattern : new RegExp(`^(${pattern})$`, "u"));
export const isUntranslated = (text) => PATTERNS.some((pattern) => pattern.test(text));
