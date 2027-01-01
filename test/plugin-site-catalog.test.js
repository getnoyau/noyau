// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { safeIcon } from "../scripts/sync-plugin-registry.mjs";

test("site icons: plain shapes kept, anything scriptable refused", () => {
  const icon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18"/></svg>';
  assert.equal(safeIcon(icon), icon);
  for (const bad of ['<svg><script>alert(1)</script></svg>', '<svg onload="x()"><path d="M1"/></svg>', '<svg><a href="https://x"><path d="M1"/></a></svg>', '<svg><path d="M1" fill="url(#x)"/></svg>', '<svg><style>*{}</style></svg>', "<img src=x>"]) assert.equal(safeIcon(bad), null, bad);
});
