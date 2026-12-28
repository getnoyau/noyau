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
const PARTLY_READ = "This window was only partly read: what is missing here may still be on a screenshot.";

test("an element that never answers does not hide the browser window that holds it", () => {
  const { windows } = read([program(20, "Google Chrome", NEWS, { states: ["ACTIVE"], children: [{ isFrozen }] })], "windows");
  assert.deepEqual(windows, [{ title: NEWS, url: "", x: 0, y: 0, width: 1000, height: 700, active: true }]);
});

test("a reply box that says no more than \"editable\" is a field with its place, once, and never the lines in it", () => {
  const states = ["EDITABLE"];
  const box = { role: "section", name: "Add a reply...", states, box: [20, 300, 400, 20], children: [{ role: "paragraph", name: "", states, box: [20, 300, 400, 20], children: [{ role: "static", name: "Hello", states, box: [20, 300, 50, 20] }] }] };
  const page = { role: "document-web", name: "Post", states, children: [{ role: "section", name: "Not to write in", box: [20, 100, 400, 20] }] };
  const of = (children) => read([program(20, "Google Chrome", NEWS, { states: ["ACTIVE"], children })], "front", { pid: 20, title: NEWS }).controls.map(({ tag, type, label, x, y }) => [tag, type, label, x, y]);
  assert.deepEqual(of([box]), [["input", "text", "Add a reply...", 220, 310]]);
  assert.deepEqual(of([page]), []);
});

test("a link of a page says where it leads, and one that gives no address keeps its place without one", () => {
  const link = (name, rest) => ({ role: "link", name, box: [10, 10, 100, 20], ...rest });
  const links = [link("Post", { href: "https://www.example.com/p/abc/?a=1" }), link("Script", {}), link("Odd", { href: "javascript:void(0)" }), link("Long", { href: `https://example.com/${"a".repeat(3000)}` })];
  const { controls } = read([program(20, "Google Chrome", NEWS, { states: ["ACTIVE"], children: links })], "front", { pid: 20, title: NEWS });
  assert.deepEqual(controls.map(({ label, href }) => [label, href]), [["Post", "https://www.example.com/p/abc/?a=1"], ["Script", ""], ["Odd", ""], ["Long", ""]]);
  const mail = read([program(30, "Mail", "Inbox", { states: ["ACTIVE"], children: [links[0]] })], "front", { pid: 30, title: "Inbox" });
  assert.equal(mail.controls[0].href, undefined, "only a browser shows web pages");
});

test("a frozen window in front is never replaced by another one", () => {
  for (const states of [["ACTIVE"], []]) {
    for (const wanted of [[], ["front", "null"], ["front", BANK]]) {
      const page = read([bank({ isFrozen }), news(states)], ...wanted);
      assert.deepEqual(page, { note: "The window in front did not answer: use screenshots." }, JSON.stringify([states, wanted]));
    }
  }
});

test("a program that freezes behind the front window changes nothing", () => {
  const frozen = program(30, "editor", "Notes", { isFrozen });
  const page = read([frozen, news(["ACTIVE"])], "front", { pid: 20, title: NEWS });
  assert.deepEqual([page.title, page.controls.map((control) => control.label)], [NEWS, ["Read more"]]);
  assert.equal(read([frozen, bank()], "password", BANK).focus, "password");
});

test("a window in front that exposes nothing is not replaced by the browser behind it", () => {
  for (const states of [["ACTIVE"], []]) assert.equal(read([news(states)], "front", { pid: 40, title: "Terminal" }).controls, undefined);
  assert.deepEqual(read([news()], "front", {}), { note: "No window is in front." });
  assert.equal(read([news()], "front", "null").title, NEWS, "a bare X server names none: the browser");
});

test("the window in front is found when its title changed, among others of its process, or in a sandbox", () => {
  const two = { pid: 20, name: "Google Chrome", children: [{ name: "Old", children: [] }, { name: `${NEWS} - Memory usage`, states: ["ACTIVE"], children: [] }] };
  assert.equal(read([two], "front", { pid: 20, title: NEWS }).title, `${NEWS} - Memory usage`);
  assert.equal(read([news(["ACTIVE"])], "front", { pid: 2, title: NEWS }).title, NEWS);
  assert.equal(read([news()], "front", { pid: 2, title: NEWS }).title, undefined, "the same title is not enough");
});

test("a page read by its title is that one or none, and a silent part is told", () => {
  assert.deepEqual(read([news(["ACTIVE"])], "read", "Shop"), { note: "No window has this title." });
  const holed = program(20, "Google Chrome", NEWS, { children: [{ isFrozen }, { role: "push-button", name: "Buy", box: [0, 0, 9, 9] }] });
  const page = read([holed], "read", NEWS);
  assert.deepEqual([page.controls.length, page.note, page.isPartial], [1, PARTLY_READ, true]);
});

test("a value comes from the window under the point only", () => {
  const key = program(10, "console", "Keys", { states: ["ACTIVE"], children: [{ role: "label", text: "sk-right", box: [5, 5, 300, 60] }] });
  const wanted = { pid: 10, title: "Keys" };
  assert.equal(read([key, news()], "value", "20", "20", wanted).value, "sk-right", "a smaller element of the window behind loses");
  assert.equal(read([{ ...key, isFrozen }, news(["ACTIVE"])], "value", "20", "20", wanted).value, "");
  const holed = program(10, "console", "Keys", { children: [{ role: "label", text: "around the key", box: [5, 5, 300, 60] }, { isFrozen }] });
  assert.equal(read([holed], "value", "20", "20", wanted).value, "", "the silent part may be the one under the point");
});

test("a slow program that is never silent: no guess for the vault, and a page said to be partly read", () => {
  const slowS = 0.4;
  const key = { role: "label", name: "Your key", text: "sk-right", box: [5, 5, 300, 60], slowS };
  const keys = (depth) => program(10, "console", "Keys", { states: ["ACTIVE"], children: [Array.from({ length: depth }).reduce((inner) => ({ role: "panel", children: [inner], slowS }), key)] });
  const wanted = { pid: 10, title: "Keys" };
  assert.equal(read([keys(1)], "value", "20", "20", wanted).value, "sk-right");
  assert.equal(read([keys(6)], "value", "20", "20", wanted).value, "");
  assert.equal(read([keys(1)], "front", wanted).note, undefined);
  assert.equal(read([keys(6)], "front", wanted).note, PARTLY_READ);
});

test("an application that does not say its toolkit may be one that gives wrong places: none is used", () => {
  const console_ = program(10, "console", "Keys", { children: [{ role: "push-button", name: "Copy", text: "sk-elsewhere", box: [5, 5, 300, 60] }], toolkit: "GTK" });
  const wanted = { pid: 10, title: "Keys" };
  assert.equal(read([console_], "front", wanted).withoutPlaces, true);
  assert.deepEqual(read([{ ...console_, isToolkitSilent: true }], "front", wanted), { note: "The window in front did not answer: use screenshots." });
  for (const isToolkitSilent of [false, true]) assert.equal(read([{ ...console_, isToolkitSilent }], "value", "20", "20", wanted).value, "");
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

test("the menus of an application are listed, and the entries of one that is open are marked; a menu of a web page is not a button", () => {
  const box = [10, 10, 60, 20];
  const app = program(30, "editor", "Note", { states: ["ACTIVE"], children: [
    { role: "menu-bar", box, children: [{ role: "menu", name: "File", box, children: [{ role: "menu-item", name: "New", box }, { role: "menu", name: "Recent", box }] }, { role: "menu-item", name: "Help", box }] },
    { role: "section", box, children: [{ role: "menu", name: "Account", box, children: [{ role: "menu-item", name: "Sign out", box }] }] },
  ] });
  const { controls } = read([app], "front", { pid: 30, title: "Note" });
  assert.deepEqual(controls.map(({ tag, label, inMenu }) => [tag, label, Boolean(inMenu)]).sort(), [["menuitem", "File", false], ["menuitem", "Help", false], ["menuitem", "New", true], ["menuitem", "Recent", true], ["menuitem", "Sign out", true]]);
});

test("a list of the browser itself, open over the page, is told; a list of the page or of another application is not", () => {
  const box = [10, 10, 60, 20];
  const list = (name) => ({ role: "list-box", name, box, children: [{ role: "list-item", name: "Noyau Shop Paris", box }] });
  const marked = ({ controls }) => controls.filter((item) => item.inBrowserList).map((item) => `${item.tag} ${item.label}`);
  const page = (...held) => ({ role: "document-web", box, children: [{ role: "check-box", name: "I accept the terms", box }, ...held] });
  const answer = (name, ...children) => read([program(20, name, NEWS, { states: ["ACTIVE"], children })], "front", { pid: 20, title: NEWS });
  const opened = (...children) => answer("Google Chrome", ...children).hasOpenList;
  assert.equal(opened(page(), { role: "frame", box, children: [list("Autofill")] }), true);
  assert.equal(opened(page({ role: "section", box, children: [list("Plan")] })), undefined);
  assert.equal(opened(page()), undefined);
  assert.equal(opened({ role: "panel", box, children: [list("Files")] }), undefined, "no page: a list is a usual part of the window");
  const mail = answer("Mail", { role: "panel", box, children: [list("Conversations")] }, page());
  assert.deepEqual([mail.hasOpenList, marked(mail)], [undefined, []], "a mail program keeps its list beside the message");
  assert.deepEqual(marked(answer("Google Chrome", page(list("Steps")), { role: "frame", box, children: [list("Autofill")] })), ["listbox Autofill", "listitem Noyau Shop Paris"]);
});

test("every control of a busy window is given; past the limit, the window counts as partly read", () => {
  const busy = (count) => read([program(30, "editor", "Note", { states: ["ACTIVE"], children: Array.from({ length: count }, (_, index) => ({ role: "push-button", name: `Row ${index}`, box: [0, 0, 9, 9] })) })], "front", { pid: 30, title: "Note" });
  const some = busy(400);
  assert.deepEqual([some.controls.length, some.isPartial], [400, undefined]);
  const many = busy(2100);
  assert.deepEqual([many.controls.length, many.isPartial], [2000, true]);
});

const words = (text, rest) => ({ role: "static", text, ...rest });
const block = (children, rest) => ({ role: "section", children, ...rest });
const POST = "https://social.test/p/1";
const site = (children, rest = {}) => ({ role: "document-web", name: "Post", address: POST, children, ...rest });
const documentOf = (children, { rest, beside = [], ...more } = {}) => read([program(20, "Google Chrome", NEWS, { states: ["ACTIVE"], children: [{ role: "page-tab", name: "Post" }, ...beside, site(children, rest)], ...more })], "document", { pid: 20, title: NEWS });
const textsOf = (answer) => answer.lines.map((line) => line.text);

test("a whole page is read in its own order, with what comes twice, what is scrolled away, and what each line is", () => {
  const comment = (name, text, rest) => block([{ role: "link", name, href: `https://social.test/${name}` }, block([words(text)]), { role: "push-button", name: "Reply", box: [10, 40, 60, 20], ...rest }], rest);
  const answer = documentOf([comment("ana", "Same words"), comment("bob", "Same words", { isOffScreen: true }), block([words("Never shown")], { isHidden: true }), { role: "entry", name: "Add a comment", text: "half a thought", states: ["EDITABLE"] }]);
  assert.deepEqual(answer.lines, [
    { text: "ana", kind: "link" }, { text: "Same words", kind: "text" }, { text: "Reply", kind: "button", box: { x: 10, y: 40, width: 60, height: 20 } },
    { text: "bob", kind: "link" }, { text: "Same words", kind: "text" }, { text: "Reply", kind: "button" },
    { text: "Add a comment", kind: "field" },
  ]);
  assert.deepEqual([answer.url, answer.tabs, answer.isTruncated, answer.hasGap], [POST, 1, false, false]);
  assert.deepEqual(answer.links.map((link) => link.href), ["https://social.test/ana", "https://social.test/bob"]);
  assert.deepEqual(answer.fields, [{ label: "Add a comment", isFilled: true }], "what a person typed is never told, only that there is something");
  assert.ok(!JSON.stringify(answer).includes("half a thought"));
});

test("a window a page opens over itself is counted, and what is in it is told apart, with the place of its field", () => {
  const button = (name) => ({ role: "push-button", name, box: [10, 10, 100, 20] });
  const dialog = (children, rest) => ({ role: "dialog", name: "Reply", children, ...rest });
  const page = documentOf([words("Behind"), button("Reply"), block([dialog([words("fan_one"), { role: "section", name: "", states: ["EDITABLE"], text: "half", box: [20, 300, 400, 20] }, button("Post")])]), words("After")]);
  assert.deepEqual(page.lines.map(({ text, inDialog }) => [text, Boolean(inDialog)]), [["Behind", false], ["Reply", false], ["fan_one", true], ["Post", true], ["After", false]]);
  assert.deepEqual([page.dialogs, page.hasGap], [1, false]);
  assert.deepEqual(page.fields, [{ label: "", isFilled: true, inDialog: true, box: { x: 20, y: 300, width: 400, height: 20 } }], "a field without a name is told all the same, and never what it holds");
  assert.equal(documentOf([words("Alone")]).dialogs, 0);
  assert.equal(documentOf([dialog([words("One")]), dialog([words("Two")])]).dialogs, 2);
});

test("a document that was not read whole says where: at its end, or somewhere", () => {
  const isWhole = ({ isTruncated, hasGap }) => [isTruncated, hasGap];
  const slow = documentOf([block([words("First")]), ...Array.from({ length: 30 }, (_, index) => block([words(`Line ${index}`, { slowS: 0.3 })]))]);
  assert.deepEqual([textsOf(slow)[0], ...isWhole(slow)], ["First", true, false]);
  assert.deepEqual(isWhole(documentOf([block([words("Read")]), block([words("Lost")], { isFrozen })])), [false, true], "a program that stops answering leaves a hole, not an end");
  assert.equal(documentOf([block([words("Read")])], { rest: { address: [POST, "https://social.test/p/2"] } }).hasGap, true, "the page went elsewhere meanwhile");
});

test("a very long list is read in order up to the cut, and one that moves meanwhile has a hole", () => {
  const list = (rest, slowS = 0) => documentOf([block(Array.from({ length: 1200 }, (_, index) => block([words(`Line ${index}`, { slowS })])), rest)]);
  const isInOrder = (answer) => textsOf(answer).every((text, index) => text === `Line ${index}`);
  const whole = list({});
  assert.deepEqual([textsOf(whole).length, isInOrder(whole), whole.isTruncated, whole.hasGap], [1200, true, false, false]);
  const cut = list({}, 0.01);
  assert.ok(textsOf(cut).length > 100 && textsOf(cut).length < 1200 && isInOrder(cut), "what comes before the cut is there");
  assert.deepEqual([cut.isTruncated, cut.hasGap], [true, false]);
  for (const call of [2, 499, 500, 501, 502, 700, 1001, 1500]) assert.equal(list({ movesAfter: call }).hasGap, true, `one entry was skipped without a word: call ${call}`);
});

test("a short list that changes while it is read has a hole: an entry skipped, or gone before its turn", () => {
  const list = (rest) => documentOf([block(Array.from({ length: 40 }, (_, index) => block([words(`Line ${index}`)])), rest)]);
  assert.equal(list({}).hasGap, false);
  for (let call = 2; call <= 80; call += 1) {
    for (const change of ["movesAfter", "losesAfter"]) {
      const answer = list({ [change]: call });
      const numbers = textsOf(answer).flatMap((text) => /^Line (\d+)$/.exec(text)?.[1] ?? []).map(Number);
      const isWhole = numbers.length === 40 && numbers.every((number, index) => number === index);
      assert.ok(answer.hasGap || isWhole, `${change} at call ${call}: ${numbers}`);
      if (call <= 40) assert.equal(answer.hasGap, true, `${change} at call ${call}`);
    }
  }
  // Pushed behind the last place that was asked for.
  const grown = list({ growsAfter: 1 });
  assert.deepEqual([grown.hasGap, textsOf(grown).at(-1)], [false, "Line 39"]);
});

test("what is written in a box is never the name of the link or the button around it, nor of a title that can be written in", () => {
  const DRAFT = "an answer nobody has sent";
  const box = { role: "section", states: ["EDITABLE"], name: "Note", text: DRAFT, children: [words(DRAFT)] };
  for (const role of ["link", "push-button", "list-item", "menu-item", "page-tab"]) {
    for (const inner of [box, block([block([box])])]) {
      const answer = documentOf([{ role, name: `Edit note ${DRAFT}`, href: POST, children: [words("Edit note"), inner] }, words("After")]);
      assert.ok(!JSON.stringify(answer).includes(DRAFT), `${role}: ${JSON.stringify(answer.lines)}`);
      assert.deepEqual([textsOf(answer), answer.fields, answer.hasGap], [["Edit note", "Note", "After"], [{ label: "Note", isFilled: true }], false], role);
      if (role === "link") assert.deepEqual(answer.links, [{ label: "", href: POST }]);
    }
  }
  const title = documentOf([{ role: "heading", states: ["EDITABLE"], name: DRAFT, text: DRAFT }]);
  assert.deepEqual([title.lines, title.fields], [[], [{ label: "", isFilled: true }]]);
  const plain = documentOf([{ role: "link", name: "ana", href: POST, children: [words("ana")] }]);
  assert.deepEqual(plain.links, [{ label: "ana", href: POST }]);
});

test("a document has the address its page gives, never one from a bar, and no other window is read in its place", () => {
  const firefox = documentOf([words("Hello")], { rest: { addressKey: "DocURL" } });
  assert.equal(firefox.url, POST);
  const none = documentOf([words("Hello")], { rest: { address: "" }, beside: [{ role: "entry", name: "Address and search bar", text: POST, states: ["EDITABLE"] }] });
  assert.deepEqual([none.url, none.lines, none.hasGap], [undefined, undefined, true]);
  const behind = read([bank(), program(20, "Google Chrome", NEWS, { children: [site([words("Hello")])] })], "document", BANK);
  assert.deepEqual([behind.lines, behind.hasGap], [undefined, true]);
});
