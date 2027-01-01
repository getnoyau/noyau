// SPDX-License-Identifier: AGPL-3.0-only
// One approval for a short task in a system panel: what the card may list, what is done under it, and everything that ends it.
import test from "node:test";
import assert from "node:assert/strict";
import { ScreenSession } from "./session.js";

const PATH = "/usr/local/bin/node";
const FILES = ["open-files Add", `type ${PATH}`, "press Enter", "click Open"];
const button = (label, x, y) => ({ tag: "button", type: "", label, x, y, width: 20, height: 20 });
const field = (label, x, y) => ({ tag: "input", type: "text", label, x, y, width: 200, height: 20 });
const box = (label, x, y, checked) => ({ tag: "input", type: "checkbox", label, x, y, width: 20, height: 20, checked });
const windowOf = (id, title) => ({ id, title, app: "System Settings", appId: "com.apple.systempreferences", x: 0, y: 0, width: 900, height: 600 });
const PANEL = { ...windowOf(1, "Full Disk Access"), text: "Full Disk Access\nAllow these applications", controls: [button("Add", 30, 580), button("Remove", 60, 580), box("Backup", 800, 200, false), field("Search", 100, 20)] };
const SHEET = { ...windowOf(2, "System Settings"), text: "Applications\nnode", controls: [button("Cancel", 700, 580), button("Open", 800, 580), { tag: "select", type: "", label: "bin", x: 400, y: 40, width: 90, height: 20 }] };
const PATH_BOX = { ...windowOf(3, "System Settings"), text: "", controls: [field("", 300, 100)] };

// System Settings, as the helper tells it: a stack of windows, the last one in front. on: what each click, key or text sets off.
async function setup(t, on = {}, { isSheetInTree = false, mode = "autonomous" } = {}) {
  const mac = { stack: [structuredClone(PANEL)], value: null, panel: "com.apple.Full-Disk", done: [], isPower: false, isAsked: false, aheadMs: 0, page: {} };
  const top = () => mac.stack.at(-1);
  mac.show = (window) => { mac.stack.push(structuredClone(window)); };
  mac.close = () => { mac.stack.pop(); };
  mac.main = () => mac.stack[0];
  const REAL = {
    Add: () => mac.show(SHEET), Open: () => { mac.close(); mac.main().text += "\nnode"; }, Backup: () => { mac.main().controls[2].checked = true; },
    type: (text) => { mac.value = text; if (text.startsWith("/")) mac.show(PATH_BOX); }, Enter: () => { if (top().id === 3) mac.close(); }, ...on,
  };
  const nothing = async () => {};
  let pointer = null;
  const driver = {
    open: nothing, close: () => {}, releaseAll: nothing, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false, pointer: async () => pointer, banner: () => {},
    move: async (point) => { pointer = point; }, isPasswordFocused: async () => false, isPasswordAsked: async () => mac.isAsked, powerChoice: async () => mac.isPower, settingsPanel: async () => mac.panel, fieldValue: async () => mac.value,
    windows: async () => (isSheetInTree ? mac.stack.slice(0, 1) : mac.stack).toReversed().map(({ text: _text, controls: _controls, ...window }, index) => ({ ...window, isActive: index === 0 })),
    readPage: async () => {
      const read = isSheetInTree ? mac.stack : [top()];
      return { title: read[0].title, text: read.map((window) => window.text).join("\n"), controls: read.flatMap((window) => window.controls).map((control) => ({ ...control })), ...mac.page };
    },
    button: async (_name, isDown) => {
      if (!isDown) return;
      const hit = (isSheetInTree ? mac.stack.flatMap((window) => window.controls).toReversed() : top().controls).find((control) => Math.abs(control.x - pointer.x) < 10 && Math.abs(control.y - pointer.y) < 10);
      mac.done.push(`click ${hit?.label ?? "?"}`);
      await REAL[hit?.label]?.(mac);
    },
    press: async (key) => { mac.done.push(`press ${key}`); await REAL[key]?.(mac); },
    type: async (text) => { mac.done.push(`type ${text}`); await REAL.type(text, mac); }, paste: async (text) => { mac.done.push(`type ${text}`); await REAL.type(text, mac); },
  };
  const session = await new ScreenSession({ sessionId: "noyau-agent-own", driver, mode, now: () => Date.now() + mac.aheadMs }).start();
  session.task.settleMs = 20;
  t.after(() => session.close());
  const approve = async (steps) => { const card = await session.requestTask("system", "Let node read the disk", steps); session.answerConfirm(card.id, true); return card; };
  const click = (label) => session.clickNamed(label, { recheck: null });
  const type = (text) => session.act("agent", { type: "type", text, fromShot: true });
  const press = (key) => session.act("agent", { type: "press", key, fromShot: true });
  const ended = () => session.steps.findLast((step) => step.action === "task-ended");
  return { mac, session, approve, click, type, press, ended };
}

const NEEDS_CARD = /one-tap confirmation first \(system\)/;

test("a box is ticked only from the state on the card, and its new state is checked", async (t) => {
  const it = await setup(t);
  const card = await it.approve(["click Backup"]);
  assert.equal(card.steps[0].turns, "on");
  assert.equal((await it.click("Backup")).task.done, 1);
  const stuck = await setup(t, { Backup: () => {} });
  await stuck.approve(["click Backup", "click Add"]);
  assert.match((await stuck.click("Backup")).task.note, /not in the state/);
  const changed = await setup(t);
  await changed.approve(["click Backup"]);
  changed.mac.main().controls[2].checked = true;
  await assert.rejects(changed.click("Backup"), /Nothing was done.*state that was approved/);
  assert.deepEqual(changed.mac.done, []);
});

test("the only button without a name is accepted by its role", async (t) => {
  const it = await setup(t);
  it.mac.main().controls.push(button("", 450, 300));
  const card = await it.approve(["click [button]"]);
  assert.deepEqual(card.steps, [{ do: "click", name: "[button]", isUnnamed: true, role: "button", place: "middleCenter" }]);
  assert.equal((await it.click("[button]")).task.done, 1);
});

test("declined, or approved for steps, it opens nothing else", async (t) => {
  const it = await setup(t);
  const card = await it.session.requestTask("system", "x", ["click Add"]);
  await assert.rejects(it.click("Add"), NEEDS_CARD);
  it.session.answerConfirm(card.id, false);
  await assert.rejects(it.click("Add"), NEEDS_CARD);
  await it.approve(["click Remove"]);
  assert.equal(it.session.confirmations.isApproved("system"), false);
});

const ENDS_IT = {
  "another click": ["action", ({ click }) => click("Remove")],
  "a click by coordinates on the listed button": ["action", ({ session }) => session.act("agent", { type: "click", x: 30, y: 580, fromShot: true })],
  "a later step first": ["action", ({ type }) => type(PATH)],
  "a double click": ["action", ({ session }) => session.clickNamed("Add", { count: 2 })],
  "a scroll": ["action", ({ session }) => session.act("agent", { type: "scroll", deltaY: 100 }).catch(() => {})],
  "another window brought in front": ["action", ({ session }) => session.act("agent", { type: "focus", id: 1 }).catch(() => {})],
  "a secret filled in": ["action", ({ session }) => session.fillSecretAt(null, "x").catch(() => {})],
  "the person taking the screen": ["taken", ({ session }) => session.setController("user")],
  "the person at the mouse": ["taken", ({ session }) => session.physicalInput("key")],
  "a change of mode": ["mode", ({ session }) => session.setMode("supervised")],
  "the end of the task": ["closed", ({ session }) => session.close()],
};
for (const [what, [reason, act]] of Object.entries(ENDS_IT)) {
  test(`it ends: ${what}`, async (t) => {
    const it = await setup(t);
    await it.approve(FILES);
    await Promise.resolve(act(it)).catch(() => {});
    assert.equal(it.ended()?.reason, reason);
    assert.equal(it.session.task.isLive(), false);
    assert.deepEqual(it.mac.done.filter((line) => line.startsWith("click")), []);
  });
}
