// SPDX-License-Identifier: AGPL-3.0-only
// Banc e2e avec les styles de l'application et un thème (?theme=light) pour comparer les rendus.
import "../src/styles.css";
import "../src/design/theme-neutral.css";
import "../src/design/theme-light.css";
import "../src/design/themes.css";
import "../src/design/tokens.css";
import "../src/design/shell.css";
import "../src/threads/threads.css";

document.documentElement.dataset.theme = new URLSearchParams(location.search).get("theme") || "noyau";
