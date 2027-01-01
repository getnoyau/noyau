// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ownTarget } from "./note-links.js";

const ORIGIN = "https://noyau.example.com";

test("only this Noyau's own address opens inside it, and only the id is kept", () => {
  const session = { kind: "session", id: "agent-1" };
  for (const href of ["/?session=agent-1", "?session=agent-1", `${ORIGIN}/?session=agent-1`, "/?note=n1&approve=1&session=agent-1#allow"]) assert.deepEqual(ownTarget(href, ORIGIN), session, href);
  assert.deepEqual(ownTarget("/?todo=t1", ORIGIN), { kind: "todo", id: "t1" });
  assert.deepEqual(ownTarget("/?note=n1", ORIGIN), { kind: "note", id: "n1" });
  for (const href of ["https://example.com/?session=agent-1", "//example.com/?session=agent-1", "/\\example.com/?session=agent-1", "http://noyau.example.com/?session=agent-1", "/files/a.png?session=agent-1", "/?session=", "/", "", "#top"]) assert.equal(ownTarget(href, ORIGIN), null, href);
});
