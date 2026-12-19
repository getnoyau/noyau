// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { cgroupHeadroomMb } from "./cgroup-memory.js";

const MB = 2 ** 20;

test("the tightest limit among the parents counts, with file cache as free memory", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-cgroup-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const group = async (name, { high = "max", max = "max", current, inactive = 0, active = 0 }) => {
    await fs.mkdir(path.join(root, name), { recursive: true });
    const files = { "memory.high": high, "memory.max": max, "memory.current": current * MB, "memory.stat": `anon 5\ninactive_file ${inactive * MB}\nactive_file ${active * MB}\n` };
    for (const [file, value] of Object.entries(files)) await fs.writeFile(path.join(root, name, file), `${value}\n`);
  };
  await fs.mkdir(path.join(root, "self"));
  const read = () => cgroupHeadroomMb({ proc: root, cgroupRoot: root });
  assert.equal(await read(), Infinity, "no cgroup v2");
  await fs.writeFile(path.join(root, "self/cgroup"), "0::/app.slice/noyau.service\n");
  await group("app.slice/noyau.service", { current: 900 });
  await group("app.slice", { current: 11_000 });
  assert.equal(await read(), Infinity, "no limit set");
  await group("app.slice", { high: 12_000 * MB, max: 13_000 * MB, current: 11_000, inactive: 300, active: 200 });
  assert.equal(await read(), 1500);
  await group("app.slice/noyau.service", { max: 1000 * MB, current: 900 });
  assert.equal(await read(), 100);
  await group("app.slice", { high: 1000 * MB, current: 1400 });
  assert.equal(await read(), 0, "never negative");
});
