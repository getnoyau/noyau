// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ftsEntries, splitSteps } from "./antigravity-fts.js";

test("splits FTS bodies on UTF-8 byte offsets", () => {
  assert.deepEqual(splitSteps("éaB", [[1, 0], [3, 2]], "user").map((s) => s.text), ["é", "aB"]);
});

test("last agent text before the next prompt is the answer, earlier ones are notes", () => {
  const body = (parts) => {
    let at = 0;
    const offsets = parts.map(([step, text]) => { const offset = [step, at]; at += Buffer.byteLength(text); return offset; });
    return { text: parts.map(([, text]) => text).join(""), offsets };
  };
  const user = body([[0, "MÉMOIRE NOYAU COMMUNE x"], [3, "demande"]]);
  const agent = body([[1, "ok prêt"], [2, ""], [4, "note"], [5, ""], [6, "réponse"]]);
  const chunks = [{ user: user.text, userOffsets: user.offsets, agent: agent.text, agentOffsets: agent.offsets }];
  const entries = ftsEntries(chunks);
  assert.deepEqual(entries.map((e) => [e.role, e.text, e.final]), [
    ["assistant", "ok prêt", true],
    ["user", "demande", undefined],
    ["assistant", "note", false],
    ["assistant", "réponse", true],
  ]);
});
