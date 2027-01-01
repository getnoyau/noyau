// SPDX-License-Identifier: AGPL-3.0-only
// The accessibility tree is a stand-in that answers as the real library does: a call to a frozen program raises nothing, it gives
// -1, "" or None once its time is over. The clock is a stand-in too, and past 12 s the caller has given up.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const READER = fileURLToPath(new URL("./page-reader.py", import.meta.url));
const HARNESS = `
import json, runpy, sys, time, types
clock = {"s": 0.0, "limit": 15.0}
time.monotonic = lambda: clock["s"]
def hang(empty):
    clock["s"] += clock["limit"]
    if clock["s"] > 12: sys.exit("the caller gave up")
    return empty
class States:
    def __init__(self, names): self.names = names
    def contains(self, name): return name in self.names
class Node:
    def __init__(self, spec): self.spec, self.is_frozen = spec, spec.get("isFrozen", False)
    def tell(self, value, empty):
        clock["s"] += self.spec.get("slowS", 0)
        return hang(empty) if self.is_frozen else value
    def get_name(self): return self.tell(self.spec.get("name", ""), "")
    def get_role(self): return self.tell(types.SimpleNamespace(value_nick=self.spec.get("role", "frame")) if self.spec.get("role") != "password-text" else "PASSWORD", None)
    def get_parent(self): return self.tell(self.parent, None)
    def get_role_name(self): return self.tell(self.spec.get("role", "frame"), "")
    def get_state_set(self): return self.tell(States(([] if self.spec.get("isHidden") else ["VISIBLE"] if self.spec.get("isOffScreen") else ["SHOWING", "VISIBLE"]) + self.spec.get("states", [])), States([]))
    def get_child_count(self): return self.tell(len(self.spec.get("children", [])), -1)
    def get_child_at_index(self, index):
        # The same element is the same object each time, as in the real library. movesAfter: its list loses its first entry after so many calls.
        self.calls = getattr(self, "calls", 0) + 1
        self.known = getattr(self, "known", {})
        if self.calls == self.spec.get("movesAfter"): self.spec["children"].append(self.spec["children"].pop(0))
        # losesAfter: its first entry goes away and answers nothing from then on, as a new one comes at the end.
        if self.calls == self.spec.get("losesAfter"):
            gone = self.spec["children"].pop(0); self.spec["children"].append({"role": "static", "name": "New"})
            if id(gone) in self.known: self.known[id(gone)].spec = {"isHidden": True}
        if self.calls == self.spec.get("growsAfter"): self.spec["children"].insert(0, {"role": "static", "name": "Newest", "text": "Newest"})
        if index >= len(self.spec["children"]): return self.tell(None, None)
        child = self.known.setdefault(id(self.spec["children"][index]), Node(self.spec["children"][index]))
        child.is_frozen = child.is_frozen or self.is_frozen
        child.parent = self
        return self.tell(child, None)
    def get_extents(self, _):
        x, y, width, height = self.tell(self.spec.get("box", [0, 0, 1000, 700]), [0, 0, 0, 0])
        return types.SimpleNamespace(x=x, y=y, width=width, height=height)
    def get_hyperlink(self): return types.SimpleNamespace(get_uri=lambda _: self.tell(self.spec["href"], "")) if "href" in self.spec else None
    def get_process_id(self): return self.spec.get("pid", 0)
    def get_toolkit_name(self): return hang("") if self.spec.get("isToolkitSilent") else self.spec.get("toolkit", "fake")
    def get_toolkit_version(self): return "4.22"
    def get_attributes(self): return {"DocURL": self.spec.get("url", "")}
    def get_document_attribute_value(self, name):
        address = self.spec.get("address", "")
        if isinstance(address, list): address = address.pop(0) if len(address) > 1 else address[0]
        return self.tell(address if name == self.spec.get("addressKey", "URI") else "", "")
def set_timeout(ms, startup_ms): clock["limit"] = ms / 1000 if startup_ms == -1 else 15.0
def text_of(node, *_): return node.tell(node.spec.get("text", ""), "")
desktop = Node({"children": json.loads(sys.argv[2])})
desktop.parent = None
Atspi = types.SimpleNamespace(init=lambda: None, set_timeout=set_timeout, get_desktop=lambda _: desktop,
    Text=types.SimpleNamespace(get_text=text_of, get_character_count=lambda node: node.tell(len(node.spec.get("text", "")), -1)),
    CoordType=types.SimpleNamespace(SCREEN=0), Role=types.SimpleNamespace(PASSWORD_TEXT="PASSWORD", MENU=types.SimpleNamespace(value_nick="menu"), MENU_BAR=types.SimpleNamespace(value_nick="menu-bar"), DOCUMENT_WEB=types.SimpleNamespace(value_nick="document-web"), PAGE_TAB=types.SimpleNamespace(value_nick="page-tab")),
    StateType=types.SimpleNamespace(**{name: name for name in ("ACTIVE", "FOCUSED", "EDITABLE", "SHOWING", "VISIBLE", "CHECKED")}))
gi = types.ModuleType("gi"); gi.require_version = lambda *_: None
repository = types.ModuleType("gi.repository"); repository.Atspi = Atspi
sys.modules.update({"gi": gi, "gi.repository": repository})
sys.argv = [sys.argv[1]] + sys.argv[3:]
runpy.run_path(sys.argv[0], run_name="__main__")
`;

const read = (tree, ...args) => JSON.parse(execFileSync("python3", ["-I", "-c", HARNESS, READER, JSON.stringify(tree), ...args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg)))], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));

const field = (role, states = [], text = "") => ({ role, name: "Field", states, text, box: [10, 10, 100, 20] });
const program = (pid, name, title, { states = [], children = [], ...rest } = {}) => ({ pid, name, children: [{ name: title, states, children }], ...rest });
const NEWS = "News - Google Chrome";
const news = (states = []) => program(20, "Google Chrome", NEWS, { states, children: [{ role: "push-button", name: "Read more", text: "sk-from-another-window", box: [10, 10, 100, 20] }] });
const bank = (rest = {}) => program(10, "bank", "Bank", { states: ["ACTIVE"], children: [field("password-text", ["FOCUSED"], "")], ...rest });
const BANK = { pid: 10, title: "Bank" };
const isFrozen = true;

test("a frozen window in front is never replaced by another one", () => {
  for (const states of [["ACTIVE"], []]) {
    for (const wanted of [[], ["front", "null"], ["front", BANK]]) {
      const page = read([bank({ isFrozen }), news(states)], ...wanted);
      assert.deepEqual(page, { note: "The window in front did not answer: use screenshots." }, JSON.stringify([states, wanted]));
    }
  }
});

test("a value comes from the window under the point only", () => {
  const key = program(10, "console", "Keys", { states: ["ACTIVE"], children: [{ role: "label", text: "sk-right", box: [5, 5, 300, 60] }] });
  const wanted = { pid: 10, title: "Keys" };
  assert.equal(read([key, news()], "value", "20", "20", wanted).value, "sk-right", "a smaller element of the window behind loses");
  assert.equal(read([{ ...key, isFrozen }, news(["ACTIVE"])], "value", "20", "20", wanted).value, "");
  const holed = program(10, "console", "Keys", { children: [{ role: "label", text: "around the key", box: [5, 5, 300, 60] }, { isFrozen }] });
  assert.equal(read([holed], "value", "20", "20", wanted).value, "", "the silent part may be the one under the point");
});

test("the focused field: a password, another one, and a failure when it could not be found out", () => {
  const typing = (states) => program(20, "Google Chrome", NEWS, { states, children: [field("entry", ["FOCUSED", "EDITABLE"], "hello")] });
  const front = { pid: 20, title: NEWS };
  assert.equal(read([bank(), typing([])], "password", BANK).focus, "password");
  assert.equal(read([typing(["ACTIVE"])], "password", front).focus, "other");
  assert.equal(read([news()], "password", front).focus, "none");
  const prompt = program(5, "gnome-shell", "Main stage", { states: ["ACTIVE"], children: [field("password-text", ["FOCUSED"])] });
  assert.equal(read([prompt, typing(["ACTIVE"])], "password", front).focus, "password", "asked by the desktop shell over the front window");
  assert.equal(read([program(6, "editor", "Notes", { states: ["ACTIVE"], children: [field("entry", ["FOCUSED"])] }), prompt, typing(["ACTIVE"])], "password", front).focus, "password", "whatever else calls itself active");
  const holed = program(20, "Google Chrome", NEWS, { children: [{ isFrozen }] });
  for (const [tree, wanted] of [[[bank({ isFrozen }), typing(["ACTIVE"])], BANK], [[bank({ isFrozen }), typing(["ACTIVE"])], "null"], [[holed], front]]) assert.throws(() => read(tree, "password", wanted));
  assert.equal(read([typing([])], "field", front).value, "hello");
  assert.equal(read([bank({ isFrozen }), typing(["ACTIVE"])], "field", BANK).value, null);
  assert.equal(read([bank({ isFrozen }), typing(["ACTIVE"])], "field").value, null);
});

const words = (text, rest) => ({ role: "static", text, ...rest });
const POST = "https://social.test/p/1";
const site = (children, rest = {}) => ({ role: "document-web", name: "Post", address: POST, children, ...rest });
const documentOf = (children, { rest, beside = [], ...more } = {}) => read([program(20, "Google Chrome", NEWS, { states: ["ACTIVE"], children: [{ role: "page-tab", name: "Post" }, ...beside, site(children, rest)], ...more })], "document", { pid: 20, title: NEWS });

test("a document has the address its page gives, never one from a bar, and no other window is read in its place", () => {
  const firefox = documentOf([words("Hello")], { rest: { addressKey: "DocURL" } });
  assert.equal(firefox.url, POST);
  const none = documentOf([words("Hello")], { rest: { address: "" }, beside: [{ role: "entry", name: "Address and search bar", text: POST, states: ["EDITABLE"] }] });
  assert.deepEqual([none.url, none.lines, none.hasGap], [undefined, undefined, true]);
  const behind = read([bank(), program(20, "Google Chrome", NEWS, { children: [site([words("Hello")])] })], "document", BANK);
  assert.deepEqual([behind.lines, behind.hasGap], [undefined, true]);
});
