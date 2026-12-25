// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { fitText, joinBlocks, packItems, packSections, splitBlocks } from "./context-blocks.js";

const TABLE = "| File | State |\n|---|---|\n| a.js | done |\n| b.js | open |";
const CODE = "```js\nconst a = 1;\n\nconst b = 2;\n```";
const SAMPLE = `# Report\n\nFirst paragraph. It has two sentences.\n\n- one\n- two\n  continued\n\n${TABLE}\n\n${CODE}\n\nLast words.`;

test("splitting then joining gives the text back", () => {
  assert.equal(joinBlocks(splitBlocks(SAMPLE)), SAMPLE);
  assert.deepEqual(splitBlocks(SAMPLE).map((block) => block.kind), ["heading", "text", "item", "item", "table", "code", "text"]);
});

test("text within the limit is untouched, line breaks included", () => {
  assert.equal(fitText(SAMPLE, 5000), SAMPLE);
});

// Deterministic generator: the same documents on every run.
function generator(seed) {
  let state = seed;
  const next = (max) => { state = (state * 1103515245 + 12345) % 2147483648; return state % max; };
  const sentence = () => `${Array.from({ length: 3 + next(12) }, () => ["alpha", "beta", "déployer", "42", "`npm test`", "gamma"][next(6)]).join(" ")}.`;
  const makers = [
    () => Array.from({ length: 1 + next(4) }, sentence).join(" "),
    () => Array.from({ length: 1 + next(5) }, () => `- ${sentence()}`).join("\n"),
    () => ["| A | B |", "|---|---|", ...Array.from({ length: 1 + next(8) }, () => `| ${next(999)} | ${sentence()} |`)].join("\n"),
    () => ["```sh", ...Array.from({ length: 1 + next(9) }, () => `run ${next(999)} --flag`), "```"].join("\n"),
    () => `## ${sentence()}`,
  ];
  return () => Array.from({ length: 1 + next(12) }, () => makers[next(makers.length)]()).join("\n\n");
}

test("no generated document is ever cut inside a line, a table or a code block, and the limit always holds", () => {
  const document = generator(7);
  for (let index = 0; index < 600; index += 1) {
    const text = document();
    const lines = new Set(text.split("\n"));
    for (const keep of ["start", "end", "both"]) for (const limit of [60, 200, 500, 1200]) {
      const fitted = fitText(text, limit, { keep });
      assert.ok(fitted.length <= limit, `${fitted.length} > ${limit}`);
      if (fitted === text.trim()) continue;
      assert.match(fitted, /characters left out\]/);
      assert.equal((fitted.match(/^```/gm) || []).length % 2, 0, "code fences are closed");
      const rows = fitted.split("\n").filter((line) => line && !line.startsWith("[…"));
      for (const row of rows) {
        // Only prose may be shortened, and then at the end of a sentence or a word.
        const isWhole = lines.has(row) || row === "```";
        assert.ok(isWhole || (/[.!?…:;]$/.test(row) && !/^\||^run /.test(row)), `cut line: ${row}`);
      }
      const firstRow = rows.findIndex((line) => line.startsWith("|"));
      if (firstRow >= 0) assert.equal(rows[firstRow], "| A | B |", "a table keeps its header");
    }
  }
});

test("an oversized block is shortened at a natural boundary and says what is missing", () => {
  const long = `${"A sentence that stands alone. ".repeat(40)}`.trim();
  const fitted = fitText(long, 300, { note: (count) => `[${count} more: recall x1]` });
  assert.match(fitted, /alone\.\n\[\d+ more: recall x1\]$/);
  const code = `\`\`\`\n${"line of code\n".repeat(100)}\`\`\``;
  assert.match(fitText(code, 300), /line of code\n```\n\[/);
});

test("a heading is never left without its section", () => {
  assert.doesNotMatch(fitText(`Intro.\n\n## Details\n\n${"word ".repeat(400)}`, 200), /Details/);
});

test("items are kept whole by priority", () => {
  const items = [{ id: 1, text: "a".repeat(50) }, { id: 2, text: "b".repeat(500) }, { id: 3, text: "c".repeat(40) }];
  const { kept, omitted } = packItems(items, 100);
  assert.deepEqual([kept.map((item) => item.id), omitted.map((item) => item.id)], [[1, 3], [2]]);
});

test("sections share one budget, and unused room goes to the next ones", () => {
  const seen = {};
  const text = packSections([
    { title: "One", max: 100, build: (room) => { seen.one = room; return "short"; } },
    { title: "Two", build: (room) => { seen.two = room; return "x".repeat(room); } },
    { title: "Three", build: () => "never" },
  ], 300);
  assert.ok(text.length <= 300);
  assert.ok(seen.one < 100 && seen.two > 250);
  assert.doesNotMatch(text, /Three/);
});
