// SPDX-License-Identifier: AGPL-3.0-only
// e2e bench with the app styles and a theme (?theme=light) to compare renderings.
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";
import "../apps/web/src/threads/threads.css";

document.documentElement.dataset.theme = new URLSearchParams(location.search).get("theme") || "noyau";
