// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { bumpVersion, DEFAULT_TITLE, fragmentFile, highestKind, isOpenEntry, kindBetween, legacyFragment, nextEntry, parseFragment, setVersion, writeEntry } from "./changelog-fragments.mjs";

const text = (title, ...items) => ({ title, items });
const released = { from: "0.1.0", to: "0.1.2", start: "2026-01-01", end: "2026-01-02", en: text("Old", "A."), fr: text("Vieux", "A fr."), es: text("Viejo", "A es."), de: text("Alt", "A de.") };
const SOURCE = `// Header.\nexport const CHANGELOG = [\n  {\n    from: "0.1.0", to: "0.1.2", start: "2026-01-01", end: "2026-01-02",\n    en: { title: "Old", items: [\n      "A.",\n    ] },\n  },\n];\n`;
const load = async (source) => (await import(`data:text/javascript,${encodeURIComponent(source)}`)).CHANGELOG;

test("fragments: a kind and plain sentences; an invisible patch may be empty", () => {
  assert.equal(fragmentFile("feat/merge queue"), "changelog.d/feat-merge-queue.json");
  assert.deepEqual(parseFragment('{"kind":"minor","en":" One. "}'), { kind: "minor", title: null, items: ["One."] });
  assert.deepEqual(parseFragment('{"kind":"patch","en":[]}').items, []);
  for (const bad of ["{", '{"kind":"big","en":"x"}', '{"kind":"minor","en":[]}', '{"kind":"patch"}', '{"kind":"patch","en":[""]}', '{"kind":"patch","en":"x","fr":"y"}', "null"]) assert.throws(() => parseFragment(bad, "f.json"), /f\.json: /);
});

test("versions: the highest kind of the batch wins, lower parts go back to zero", () => {
  assert.equal(highestKind(["patch", "minor", "patch"]), "minor");
  assert.equal(bumpVersion("0.317.13", "patch"), "0.317.14");
  assert.equal(bumpVersion("0.317.13", "minor"), "0.318.0");
  assert.equal(bumpVersion("0.317.13", "major"), "1.0.0");
  assert.equal(kindBetween("0.317.13", "0.326.3"), "minor");
  assert.equal(kindBetween("0.317.13", "0.317.13"), null);
  assert.equal(kindBetween("0.317.13", "0.316.20"), null);
});

test("only the project's own version changes, in package.json and twice in the lock file", () => {
  assert.equal(setVersion('{\n  "version": "1.0.0",\n  "x": {\n    "version": "1.0.0"\n  }\n}', "1.0.1"), '{\n  "version": "1.0.1",\n  "x": {\n    "version": "1.0.0"\n  }\n}');
  const lock = (version) => JSON.stringify({ name: "noyau", version, lockfileVersion: 3, packages: { "": { name: "noyau", version }, "node_modules/a": { version: "1.0.0" } } }, null, 2);
  assert.equal(setVersion(lock("1.0.0"), "1.0.1"), lock("1.0.1"));
});

test("a released entry is followed by a new one; later merges extend it in place", async () => {
  const first = nextEntry([released], [{ kind: "patch", title: null, items: [] }], { version: "0.1.3", date: "2026-01-03" });
  assert.equal(first.en.title, DEFAULT_TITLE);
  assert.equal(first.en.items.length, 1);
  let source = writeEntry(SOURCE, first, { isReplacing: false });
  const second = nextEntry(await load(source), [{ kind: "patch", title: "Small", items: ['Says "hi".'] }, { kind: "minor", title: "Big", items: ["New."] }], { version: "0.2.0", date: "2026-01-04" });
  source = writeEntry(source, second, { isReplacing: true });
  const changelog = await load(source);
  assert.deepEqual(changelog[0], { from: "0.1.3", to: "0.2.0", start: "2026-01-03", end: "2026-01-04", en: text("Big", 'Says "hi".', "New.") });
  assert.equal(changelog.length, 2);
  assert.deepEqual([changelog[1].to, changelog[1].en.items], ["0.1.2", ["A."]]);
  assert.ok(isOpenEntry(changelog[0]) && !isOpenEntry(released));
  assert.ok(source.startsWith("// Header.\n"));
});

test("an old-style branch gives its notes and its kind; one that rewrites main's entries is refused", () => {
  const base = { version: "0.1.2", changelog: [released] };
  const own = { from: "0.2.0", to: "0.2.1", start: "x", end: "x", en: text("Mine", "B."), fr: text("Moi", "B fr.") };
  assert.deepEqual(legacyFragment({ base, branch: { version: "0.2.1", changelog: [own, released] } }), { kind: "minor", title: "Mine", items: ["B."] });
  const extended = { ...released, to: "0.1.3", en: text("Old", "A.", "C.") };
  assert.deepEqual(legacyFragment({ base, branch: { version: "0.1.3", changelog: [extended] } }), { kind: "patch", title: "Old", items: ["C."] });
  assert.equal(legacyFragment({ base, branch: base }), null);
  assert.throws(() => legacyFragment({ base, branch: { version: "0.1.3", changelog: [{ ...released, en: text("Old", "Reworded.") }] } }), /by hand/);
});
