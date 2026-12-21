// SPDX-License-Identifier: AGPL-3.0-only
// A real server started on unreadable settings files: it must run, keep the files, and tell the administrator.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { hasTmux, startServer } from "./test-support/real-server.js";

const DAMAGED = ["mcp-servers.json", "mcp-oauth-tokens.json", "linear-accounts.json", "linked-environments.json", "teams.json"];

test("unreadable settings files do not stop Noyau and are shown to the administrator only", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const { alex, sam, data } = await startServer(t, {
    // One truncated file; the others cannot be read at all.
    prepare: async ({ data }) => {
      await fs.writeFile(path.join(data, DAMAGED[0]), '{"servers": [');
      for (const name of DAMAGED.slice(1)) await fs.mkdir(path.join(data, name));
    },
  });
  const names = await fs.readdir(data);
  const notices = (await alex("GET", "/api/notifications/feed")).data.items.filter((item) => item.kind === "storage");
  assert.equal(notices.length, DAMAGED.length);
  for (const name of DAMAGED) {
    const copy = names.find((entry) => entry.startsWith(`${name}.corrupt-`));
    assert.ok(copy, `${name} kept`);
    const notice = notices.find((item) => item.title.endsWith(name));
    assert.equal(notice.level, "alert");
    assert.ok(notice.body.includes(path.join(data, copy)), notice.body);
  }
  assert.deepEqual((await sam("GET", "/api/notifications/feed")).data.items.filter((item) => item.kind === "storage"), []);
});
