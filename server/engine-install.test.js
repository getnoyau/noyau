// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEngineInstaller, engineInstallCommands } from "./engine-install.js";

const settle = async (installer, id) => {
  for (let wait = 0; wait < 100 && installer.status(id).state === "running"; wait += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  return installer.status(id);
};

test("installation de Claude : un téléchargement qui échoue n'est jamais annoncé comme réussi", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-install-"));
  try {
    const bin = path.join(home, "bin");
    await fs.mkdir(bin);
    // curl présent mais en échec (pas de réseau) : sans pipefail, « | bash » rendait 0.
    await fs.writeFile(path.join(bin, "curl"), "#!/bin/sh\necho 'curl: (6) Could not resolve host' >&2\nexit 6\n", { mode: 0o755 });
    const [command, args] = engineInstallCommands(home).claude;
    const installer = createEngineInstaller({ home, env: { PATH: `${bin}:/usr/bin:/bin` }, commands: { claude: [command, args] } });
    installer.start("claude");
    const job = await settle(installer, "claude");
    assert.equal(job.state, "failed");
    assert.match(job.log, /Could not resolve host/);
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});

test("installation de Claude sans curl : repli sur npm dans ~/.local", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-install-"));
  try {
    const bin = path.join(home, "bin");
    await fs.mkdir(bin);
    for (const name of ["bash", "sh"]) await fs.symlink(`/bin/${name}`, path.join(bin, name));
    await fs.writeFile(path.join(bin, "npm"), "#!/bin/sh\necho \"npm $*\"\n", { mode: 0o755 });
    const [command, args] = engineInstallCommands(home).claude;
    const installer = createEngineInstaller({ home, env: { PATH: bin }, commands: { claude: [path.join(bin, command), args] } });
    installer.start("claude");
    const job = await settle(installer, "claude");
    assert.equal(job.state, "done");
    assert.ok(job.log.includes(`npm install -g --prefix ${path.join(home, ".local")} @anthropic-ai/claude-code`));
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});
