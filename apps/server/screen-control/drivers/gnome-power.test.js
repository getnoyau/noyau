// SPDX-License-Identifier: AGPL-3.0-only
// GNOME Shell's accessibility tree is a stand-in here: nothing can shut anything down.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const READER = fileURLToPath(new URL("./gnome-power.py", import.meta.url));
const HARNESS = `
import json, runpy, sys, types
class Role: DIALOG = "dialog"
class StateType: SHOWING, ACTIVE = "showing", "active"
class Node:
    def __init__(self, spec): self.spec = spec
    def get_name(self): return self.spec.get("name", "")
    def get_role(self): return self.spec.get("role", "label")
    def get_process_id(self): return 0
    def get_child_count(self):
        if self.spec.get("broken"): raise RuntimeError("no answer")
        return len(self.spec.get("children", []))
    def get_child_at_index(self, index): return Node(self.spec["children"][index])
    def get_state_set(self):
        states = [name for name in ("showing", "active") if self.spec.get(name, name == "showing")]
        return types.SimpleNamespace(contains=lambda state: state in states)
looks = json.loads(sys.argv[2])
def desktop(_):
    return Node({"children": looks[0]})
Atspi = types.SimpleNamespace(Role=Role, StateType=StateType, init=lambda: None, get_desktop=desktop)
gi = types.ModuleType("gi"); gi.require_version = lambda *_: None
repository = types.ModuleType("gi.repository"); repository.Atspi = Atspi
sys.modules.update({"gi": gi, "gi.repository": repository})
module = types.SimpleNamespace(**runpy.run_path(sys.argv[1], run_name="reader"))
import gettext, time
class Words:
    def gettext(self, text): return {"Power Off\\u2026": "\\u00c9teindre\\u2026"}.get(text, text)
    def pgettext(self, _context, text): return {"Log Out": "Fermer la session"}.get(text, text)
gettext.translation = lambda *_, **__: Words()
def sleep(_):  # the search answers meanwhile
    if len(looks) > 1:
        looks[0][0]["children"] = looks[1][0]["children"]
time.sleep = sleep
try: print(module.main())
except Exception as error: print("FAILED", error)
`;
const hasPython = (() => { try { execFileSync("python3", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })();
const skip = !hasPython && "needs python3";
const read = (...looks) => execFileSync("python3", ["-I", "-c", HARNESS, READER, JSON.stringify(looks)]).toString().trim();
const shell = (...children) => [{ name: "gnome-shell", children: [{ name: "", role: "window", ...children.at(-1), children: children.slice(0, -1) }] }];

test("GNOME's menu, search result or dialog that ends the session is seen, in the shell's language too", { skip }, () => {
  for (const name of ["Power Off…", "Restart…", "Log Out…", "Power Off", "Éteindre…", "ÉTEINDRE…", "Fermer la session"]) assert.equal(read(shell({ name }, {})), "yes", name);
  assert.equal(read(shell({ role: "dialog" }, {})), "yes", "any dialog of the shell");
});

test("ordinary surfaces of the shell are no such choice, nor one that is not showing", { skip }, () => {
  for (const name of ["Power Off Menu", "Suspend", "Lock Screen", "Files", ""]) assert.equal(read(shell({ name }, { active: true })), "no", name);
  assert.equal(read(shell({ name: "Power Off…", showing: false }, {})), "no");
});

test("while the shell has the keyboard, a search still running is looked at again", { skip }, () => {
  assert.equal(read(shell({ name: "Files" }, { active: true }), shell({ name: "Log Out" }, { active: true })), "yes");
});

test("a shell that is not there, shows nothing or does not answer is a failure, never a no", { skip }, () => {
  assert.match(read([{ name: "zenity", children: [] }]), /^FAILED/);
  assert.match(read([{ name: "gnome-shell", children: [] }]), /^FAILED/);
  assert.match(read([{ name: "gnome-shell", broken: true }]), /^FAILED/);
});
