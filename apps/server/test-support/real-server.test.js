// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { killTmuxServer } from "./killed.js";

test("the tmux of a test is stopped by its own socket, even when its folder is gone: never the machine's", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-kill-tmux-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "tmux"), `#!/bin/sh\necho "$@" > '${dir}/asked'\n`, { mode: 0o755 });
  const gone = path.join(dir, "gone");
  killTmuxServer({ PATH: `${dir}:${process.env.PATH}`, TMUX_TMPDIR: gone });
  assert.equal(fs.readFileSync(path.join(dir, "asked"), "utf8"), `-S ${gone}/tmux-${process.getuid()}/default kill-server\n`);
});
