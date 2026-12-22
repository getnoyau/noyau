// SPDX-License-Identifier: AGPL-3.0-only
// The accessibility tree is a stand-in: Chrome's window holds an element that never answers.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const READER = fileURLToPath(new URL("./page-reader.py", import.meta.url));
const HARNESS = `
import runpy, sys, types
limit = {"ms": 15000}
class Hanging:
    def get_role_name(self): return "panel"
    def get_name(self): return ""
    def get_child_count(self):
        if limit["ms"] > 2000: sys.exit("the caller gave up")
        raise RuntimeError("timeout from dbind")
class Window:
    def get_name(self): return "Checkout - Google Chrome"
    def get_role_name(self): return "frame"
    def get_child_count(self): return 1
    def get_child_at_index(self, _): return Hanging()
    def get_extents(self, _): return types.SimpleNamespace(x=0, y=0, width=1000, height=700)
    def get_state_set(self): return types.SimpleNamespace(contains=lambda _: True)
class Tree:
    def __init__(self, name, child): self.name, self.child = name, child
    def get_name(self): return self.name
    def get_child_count(self): return 1
    def get_child_at_index(self, _): return self.child
def set_timeout(ms, startup_ms): limit["ms"] = ms if startup_ms == -1 else 15000
Atspi = types.SimpleNamespace(init=lambda: None, set_timeout=set_timeout, get_desktop=lambda _: Tree("main", Tree("Google Chrome", Window())),
    CoordType=types.SimpleNamespace(SCREEN=0), StateType=types.SimpleNamespace(ACTIVE=1))
gi = types.ModuleType("gi"); gi.require_version = lambda *_: None
repository = types.ModuleType("gi.repository"); repository.Atspi = Atspi
sys.modules.update({"gi": gi, "gi.repository": repository})
sys.argv = [sys.argv[1], "windows"]
runpy.run_path(sys.argv[0], run_name="__main__")
`;

test("an element that never answers does not hide the browser window that holds it", () => {
  const { windows } = JSON.parse(execFileSync("python3", ["-I", "-c", HARNESS, READER], { encoding: "utf8" }));
  assert.deepEqual(windows, [{ title: "Checkout - Google Chrome", url: "", x: 0, y: 0, width: 1000, height: 700, active: true }]);
});
