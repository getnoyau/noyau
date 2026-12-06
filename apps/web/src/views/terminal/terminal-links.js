// SPDX-License-Identifier: AGPL-3.0-only
// CLIs hard-wrap long URLs (sign-in pages) over several rows: a row filled to the edge continues on the next one.
const URL_START = /https?:\/\//g;
const URL_CHAR = /[\w\-.~:/?#[\]@!$&'()*+,;=%]/;

export function findTerminalUrls(rows, cols) {
  const found = [];
  for (let y = 0; y < rows.length; y += 1) {
    const row = rows[y] || "";
    for (const match of row.matchAll(URL_START)) {
      let url = "";
      let line = y;
      let x = match.index;
      let end = { x, y };
      for (;;) {
        const text = rows[line] || "";
        while (x < text.length && URL_CHAR.test(text[x])) { url += text[x]; x += 1; }
        end = { x: x - 1, y: line };
        const filled = x >= text.length && text.length >= cols - 1;
        if (!filled || line + 1 >= rows.length || !URL_CHAR.test(rows[line + 1]?.[0] || " ")) break;
        line += 1;
        x = 0;
      }
      url = url.replace(/[.,;:!?)\]'"]+$/, "");
      if (url.length > 10) found.push({ url, start: { x: match.index, y }, end });
      if (line > y) y = line - 1;
      break;
    }
  }
  return found;
}
