// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { MINI_TOURS, STEP_TARGETS, WELCOME_TOUR, autoTour, checklist, filterTopics, placeBubble, readGuide, resolveTarget, tourSteps, writeGuide } from "./guide-logic.js";

const viewport = { width: 1440, height: 900 };
const bubble = { width: 320, height: 180 };

test("the full tour covers the requested features, each step has its anchors", () => {
  for (const id of ["new-agent", "conversation", "terminal", "quotas", "projects", "files", "search", "settings"]) assert.ok(WELCOME_TOUR.includes(id), id);
  for (const id of [...WELCOME_TOUR, ...Object.values(MINI_TOURS).flat()]) assert.ok(STEP_TARGETS[id]?.targets.length, id);
  assert.deepEqual(tourSteps("terminal"), ["terminal"]);
  assert.deepEqual(tourSteps("inconnue"), []);
  // Thread steps are consecutive: no home / thread round trip for every bubble.
  const prepares = WELCOME_TOUR.map((id) => STEP_TARGETS[id].prepare);
  const switches = prepares.filter((value, index) => index && value !== prepares[index - 1]).length;
  assert.equal(switches, 2);
});

test("placeBubble: below by default, above at the bottom of the screen, centered otherwise, never off screen", () => {
  const below = placeBubble({ left: 20, top: 40, width: 160, height: 32 }, bubble, viewport);
  assert.equal(below.side, "bottom");
  assert.equal(below.left, 12);
  assert.equal(below.top, 84);
  const above = placeBubble({ left: 600, top: 820, width: 200, height: 40 }, bubble, viewport);
  assert.equal(above.side, "top");
  assert.equal(above.top + bubble.height + 12, 820);
  const side = placeBubble({ left: 0, top: 0, width: 260, height: 900 }, bubble, viewport);
  assert.equal(side.side, "right");
  assert.equal(side.left, 272);
  const phone = placeBubble({ left: 0, top: 0, width: 390, height: 844 }, { width: 366, height: 200 }, { width: 390, height: 844 });
  assert.equal(phone.side, "center");
  assert.ok(phone.left >= 12 && phone.left + 366 <= 390 - 12 + 0.5);
});

test("resolveTarget takes the first visible anchor, in step order", () => {
  const hidden = { name: "view-toggle", visible: false };
  const more = { name: "thread-more", visible: true };
  const root = { querySelectorAll: (selector) => [hidden, more].filter((item) => selector === `[data-tour="${item.name}"]`) };
  assert.deepEqual(resolveTarget("terminal", root, (item) => item.visible), { element: more, anchor: "thread-more" });
  assert.equal(resolveTarget("quotas", root, () => true), null);
  assert.equal(resolveTarget("inconnue", root, () => true), null);
});

test("guide state persists and auto start happens only once", () => {
  const store = new Map();
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  assert.deepEqual(readGuide(storage), {});
  writeGuide(storage, { tourSeen: true });
  assert.deepEqual(writeGuide(storage, { tourDone: true }), { tourSeen: true, tourDone: true });
  assert.equal(autoTour({ setupCompleted: true, guide: {} }), "welcome");
  assert.equal(autoTour({ setupCompleted: true, guide: readGuide(storage) }), null);
  assert.equal(autoTour({ setupCompleted: false, guide: {} }), null);
  assert.equal(autoTour({ setupCompleted: true, guide: {}, webdriver: true }), null);
  assert.equal(autoTour({ setupCompleted: true, guide: {}, hasOwnTour: true }), null);
  assert.equal(autoTour({ search: "?demo=1&tour=welcome", webdriver: true, guide: { tourSeen: true } }), "welcome");
  const broken = { getItem: () => "{oups", setItem: () => { throw new Error("plein"); } };
  assert.deepEqual(readGuide(broken), {});
  assert.deepEqual(writeGuide(broken, { a: 1 }), { a: 1 });
});

test("getting started checklist checked from the real state", () => {
  const empty = checklist({});
  assert.equal(empty.count, 0);
  assert.equal(empty.next, "engine");
  const status = { agents: [{ label: "Claude Code", installed: true, signedIn: true }, { label: "Codex", installed: true, signedIn: false }], phoneSeenAt: null };
  const partial = checklist({ status, projects: [{ id: "p" }], sessions: [{ assistant: "shell" }], guide: {} });
  assert.deepEqual(partial.items.map((item) => item.done), [true, true, false, false, false]);
  assert.deepEqual(partial.engines, ["Claude Code"]);
  assert.equal(partial.next, "agent");
  const full = checklist({ status: { ...status, phoneSeenAt: "2026-11-27T10:00:00Z" }, projects: [{}], sessions: [{ assistant: "claude" }], guide: { tourDone: true } });
  assert.equal(full.count, full.total);
  assert.equal(full.next, null);
});

test("article search ignores accents and case, over title, text and keywords", () => {
  const topics = [{ id: "a", title: "Vue terminal", text: "Le vrai terminal", keywords: ["tmux"] }, { id: "b", title: "Quotas", text: "Abonnements restants" }];
  assert.equal(filterTopics(topics, "").length, 2);
  assert.deepEqual(filterTopics(topics, "TERMINAL vrai").map((item) => item.id), ["a"]);
  assert.deepEqual(filterTopics(topics, "abonnement").map((item) => item.id), ["b"]);
  assert.deepEqual(filterTopics(topics, "tmux").map((item) => item.id), ["a"]);
  assert.deepEqual(filterTopics(topics, "zzz"), []);
});
