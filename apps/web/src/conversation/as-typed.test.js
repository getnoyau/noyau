// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { GFM_AS_TYPED, isFormattedMessage, keepAsTyped, remarkKeepPositions } from "./as-typed.js";

const shown = (node) => (node.type === "break" ? "\n" : node.value ?? (node.children || []).map(shown).join(node.type === "root" ? "\n" : ""));
const render = (source) => { const tree = unified().use(remarkParse).use(remarkGfm, GFM_AS_TYPED).use(remarkKeepPositions).parse(source); keepAsTyped(tree, source); return tree; };

test("messages that only look like Markdown stay plain text", () => {
  for (const source of [
    "fix the # header and the * selector",
    "# install\nnpm ci\n# build\nnpm run build",
    "run src/*.js and test/**/*.test.js",
    "__init__.py in C:\\Users\\*\\dist &amp; co",
    "<div onclick=\"x()\">hello</div>",
    "diff --git a/x b/x\n@@ -1 +1 @@\n- old\n+ new",
    "> noyau@1.0.0 build\n> vite build",
    "cd ~/projects && ls ~/refs",
    "Error: boom\n    at run (file.js:1:2)\n    at main (file.js:3:4)",
    "see [error](worker) and `foo' then `bar'",
    "Title\n---\n[1]: not a footnote",
    "3. third\n7. seventh",
  ]) assert.equal(isFormattedMessage(source), false, source);
});

test("formatting keeps every other character", () => {
  const source = "Do **this**:\n\n- run `npm ci`\n- then check\n\n<b>not html</b>  # not a title\nsrc/*.js\n\n```bash\nnpm test\n```";
  assert.equal(isFormattedMessage(source), true);
  const tree = render(source);
  assert.deepEqual(tree.children.map((node) => node.type), ["paragraph", "list", "paragraph", "code"]);
  assert.equal(shown(tree.children[0]), "Do this:");
  assert.equal(shown(tree.children[2]), "<b>not html</b>  # not a title\nsrc/*.js");
  assert.ok(!JSON.stringify(tree).includes('"type":"html"'));
});

test("bare addresses next to other text do not break the message", () => {
  for (const source of ["**see** https://example.com/a_b and me@example.com, www.example.com.", "- (http://localhost:4547/?a=1&b=2)\n- `x`\n\n| u |\n|---|\n| https://example.com/x |"]) {
    assert.equal(isFormattedMessage(source), true, source);
    assert.match(shown(render(source)), /example\.com|localhost/);
  }
});

test("a title, a table and a link are formatted", () => {
  for (const source of ["## Plan\n\nfirst the server", "| A | B |\n|---|---|\n| 1 | 2 |", "see [the page](https://example.com)"]) assert.equal(isFormattedMessage(source), true, source);
});
