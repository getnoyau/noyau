// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { isSplitTracker, linkName, matchesQuery, neighbourId, selectedItem, stepId, visibleItems } from "./module-tracker-items.js";

const config = {
  titleField: "name", archive: { field: "status", value: "Posted" },
  fields: [
    { id: "name", type: "text" },
    { id: "status", type: "select", options: ["To do", "Ready", "Posted"] },
    { id: "script", type: "longtext" },
  ],
};
const items = [
  { id: "c", name: "Third", status: "To do", position: 2 },
  { id: "a", name: "Première idée", status: "To do", script: "<p>Hello <b>world</b></p>", position: 0 },
  { id: "b", name: "Second", status: "Ready", position: 1 },
  { id: "d", name: "Old", status: "Posted", position: 3, archivedAt: "2026-12-01" },
];
const ids = (list) => list.map((item) => item.id);

test("split view: written content without images only", () => {
  assert.equal(isSplitTracker(config), true);
  assert.equal(isSplitTracker({ fields: [...config.fields, { id: "cover", type: "image" }] }), false);
  assert.equal(isSplitTracker({ fields: config.fields.slice(0, 2) }), false);
});

test("selection: first item on arrival, then the chosen one, and the first of a filter that hides it", () => {
  const all = visibleItems(config, items);
  assert.deepEqual([ids(all.shown), ids(all.archived)], [["a", "b", "c"], ["d"]]);
  assert.equal(selectedItem(all, null).id, "a");
  assert.equal(selectedItem(all, "c").id, "c");
  assert.equal(selectedItem(all, "d").id, "d");
  const ready = visibleItems(config, items, { filter: "Ready" });
  assert.equal(selectedItem(ready, "c").id, "b");
  assert.equal(selectedItem(visibleItems(config, items), "c").id, "c", "the choice comes back with the filter gone");
  assert.equal(selectedItem(visibleItems(config, items, { query: "nothing like this" }), "c"), null);
});

test("selection: the item being edited stays listed at its place when it leaves the filter or is archived", () => {
  const moved = items.map((item) => item.id === "a" ? { ...item, status: "Posted", archivedAt: "2026-12-30" } : item);
  const view = visibleItems(config, moved, { filter: "To do", held: "a" });
  assert.deepEqual([ids(view.shown), ids(view.archived)], [["a", "c"], ["d"]]);
  assert.equal(selectedItem(view, "a").id, "a");
  assert.deepEqual(ids(visibleItems(config, moved, { filter: "To do" }).shown), ["c"]);
});

test("selection after a deletion: the next row, the previous one at the end, none when alone", () => {
  assert.equal(neighbourId(["a", "b", "c"], "b"), "c");
  assert.equal(neighbourId(["a", "b", "c"], "c"), "b");
  assert.equal(neighbourId(["a"], "a"), null);
});

test("arrows stop at both ends", () => {
  assert.equal(stepId(["a", "b"], "a", 1), "b");
  assert.equal(stepId(["a", "b"], "b", 1), "b");
  assert.equal(stepId(["a", "b"], "a", -1), "a");
  assert.equal(stepId([], "a", 1), null);
});

test("search ignores accents and reads the text without its tags", () => {
  assert.equal(matchesQuery(config, items[1], "premiere"), true);
  assert.equal(matchesQuery(config, items[1], "hello world"), true);
  assert.equal(matchesQuery(config, items[1], "<b>"), true, "a tag alone is no search");
  assert.equal(matchesQuery(config, items[2], "hello"), false);
});

test("link names: the site as the label writes it, else the label; no link for other values", () => {
  assert.equal(linkName("TikTok link", "https://www.tiktok.com/@acme/video/1"), "TikTok");
  assert.equal(linkName("Lien Instagram", "https://instagram.com/p/1"), "Instagram");
  assert.equal(linkName("Script link", "https://docs.example.com/1"), "Script link");
  assert.equal(linkName("Script link", "javascript:alert(1)"), null);
  assert.equal(linkName("Script link", ""), null);
});
