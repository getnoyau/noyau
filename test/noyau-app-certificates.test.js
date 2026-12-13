// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const APP = path.resolve(import.meta.dirname, "..", "scripts", "noyau-app.py");
const hasPython = spawnSync("python3", ["--version"]).status === 0;

// Loads the app without GTK and prints one decision per [target, failing address, fingerprint, trusted] case.
const DRIVER = `
import importlib.util, json, sys, types
repository = types.ModuleType("gi.repository")
for name in ("Gdk", "WebKit2", "GLib", "Gio"):
    setattr(repository, name, types.SimpleNamespace())
repository.Gtk = types.SimpleNamespace(Window=object)
gi = types.ModuleType("gi")
gi.require_version = lambda *args: None
sys.modules.update({"gi": gi, "gi.repository": repository})
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("noyau_app", sys.argv[1])
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)
print(json.dumps([app.certificate_decision(*case) for case in json.loads(sys.argv[2])]))
`;

function decisions(cases) {
  const run = spawnSync("python3", ["-c", DRIVER, APP, JSON.stringify(cases)], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

test("desktop window: an unknown certificate is accepted only on this computer or once trusted", { skip: !hasPython }, () => {
  const local = "https://127.0.0.1:4242";
  const lan = "https://192.168.1.20:4242";
  assert.deepEqual(decisions([
    [local, "https://127.0.0.1:4242/", "AA", {}],
    [local, "https://localhost:4243/", "AA", {}],
    [local, "https://[::1]:4242/", "AA", {}],
    [local, "https://example.com/?next=127.0.0.1", "AA", {}],
    [local, "https://127.0.0.1.example.com/", "AA", {}],
    [lan, "https://192.168.1.20:4242/", "AA", {}],
    [lan, "https://192.168.1.20:4242/", "AA", { "192.168.1.20": "AA" }],
    [lan, "https://192.168.1.20:4242/", "BB", { "192.168.1.20": "AA" }],
    [lan, "https://example.com/", "AA", { "example.com": "AA" }],
  ]), ["allow", "allow", "allow", "refuse", "refuse", "ask", "allow", "changed", "refuse"]);
});

test("desktop window: certificate errors are never ignored for every site", async () => {
  assert.doesNotMatch(await fs.readFile(APP, "utf8"), /TLSErrorsPolicy\.IGNORE/);
});
