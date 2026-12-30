// SPDX-License-Identifier: AGPL-3.0-only
// One approval for a short task in a system panel: what the card may list, what is done under it, and everything that ends it.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { ScreenSession } from "./session.js";

const PATH = "/usr/local/bin/node";
const FILES = ["open-files Add", `type ${PATH}`, "press Enter", "click Open"];
const MINUTE_MS = 60_000;
const button = (label, x, y) => ({ tag: "button", type: "", label, x, y, width: 20, height: 20 });
const field = (label, x, y) => ({ tag: "input", type: "text", label, x, y, width: 200, height: 20 });
const box = (label, x, y, checked) => ({ tag: "input", type: "checkbox", label, x, y, width: 20, height: 20, checked });
const windowOf = (id, title) => ({ id, title, app: "System Settings", appId: "com.apple.systempreferences", x: 0, y: 0, width: 900, height: 600 });
const PANEL = { ...windowOf(1, "Full Disk Access"), text: "Full Disk Access\nAllow these applications", controls: [button("Add", 30, 580), button("Remove", 60, 580), box("Backup", 800, 200, false), field("Search", 100, 20)] };
const SHEET = { ...windowOf(2, "System Settings"), text: "Applications\nnode", controls: [button("Cancel", 700, 580), button("Open", 800, 580), { tag: "select", type: "", label: "bin", x: 400, y: 40, width: 90, height: 20 }] };
const PATH_BOX = { ...windowOf(3, "System Settings"), text: "", controls: [field("", 300, 100)] };
const ALERT = { ...windowOf(4, "System Settings"), text: "Bypass System Protections\nChoose Folders", controls: [button("Choose Folders", 400, 300), button("Bypass", 500, 300)] };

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

const run = ({ click, type, press }, line) => {
  const [, verb, value] = line.match(/^(\S+) (.+)$/);
  return { click, "open-files": click, type, press }[verb](value);
};
const NEEDS_CARD = /one-tap confirmation first \(system\)/;

for (const isSheetInTree of [false, true]) {
  test(`the listed steps are done with one approval, each logged with its id (file window ${isSheetInTree ? "inside the panel's tree" : "a window of its own"})`, async (t) => {
    const it = await setup(t, isSheetInTree ? { type: (text, mac) => { mac.value = text; }, Enter: () => {} } : {}, { isSheetInTree });
    const card = await it.approve(FILES);
    assert.deepEqual(card.steps, [
      { do: "click", name: "Add", opensFiles: true, role: "button", place: "bottomLeft" }, { do: "type", text: PATH }, { do: "press", key: "Enter" }, { do: "click", name: "Open", isInFiles: true },
    ]);
    let last;
    for (const line of FILES) last = await run(it, line);
    assert.deepEqual(it.mac.done, ["click Add", `type ${PATH}`, "press Enter", "click Open"]);
    assert.deepEqual(last.task, { approval: card.id, done: 4, of: 4, isOver: true });
    assert.equal(it.ended(), undefined);
    assert.deepEqual(it.session.steps.filter((step) => step.approval === card.id).map((step) => step.action), ["confirm", "approve", "click", "type", "press", "click"]);
    await assert.rejects(it.click("Add"), NEEDS_CARD);
  });
}

test("the real case: macOS answers Open with Choose Folders / Bypass, and the task stops there", async (t) => {
  const it = await setup(t, { Open: (mac) => { mac.close(); mac.show(ALERT); } });
  await it.approve(FILES);
  let last;
  for (const line of FILES) last = await run(it, line);
  assert.equal(last.task.isOver, true);
  assert.match(last.task.note, /Bypass System Protections Choose Folders/);
  assert.match(last.task.note, /confirm system again/);
  await assert.rejects(it.click("Bypass"), (error) => NEEDS_CARD.test(error.message) && /Bypass System Protections/.test(error.message));
  assert.equal(it.mac.done.at(-1), "click Open");
});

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

const REFUSED = {
  "a name that is not there": [["click Export"], /No controls named "Export"/],
  "two controls of one name": [["click Twice"], /2 controls named "Twice"/],
  "more than five steps": [Array(6).fill("click Add"), /1 to 5 steps/],
  "no step": [[], /1 to 5 steps/],
  "a click by coordinates": [["click 30 580"], /No controls named/],
  "an unknown step": [["drag a b"], /not understood/],
  "a line break in a text": [["click Search", "type a\nb"], /one line/],
  "a text with no field": [["type hello"], /Click the field/],
  "a key that changes the choice": [["press ArrowDown"], /cannot be a step/],
  "a drop-down": [["click Theme"], /cannot be checked/],
  "several without a name": [["click [button]"], /No controls \[button\]/],
};
for (const [what, [steps, message]] of Object.entries(REFUSED)) {
  test(`no card for ${what}`, async (t) => {
    const { mac, session } = await setup(t);
    mac.main().controls.push(button("Twice", 300, 300), button("Twice", 300, 340), { tag: "select", type: "", label: "Theme", x: 300, y: 380, width: 90, height: 20 });
    await assert.rejects(session.requestTask("system", "x", steps), message);
    assert.equal(session.confirmations.view(), null);
  });
}

test("no card for another kind, another application, an unknown panel, or before the plan in Supervised", async (t) => {
  const { mac, session } = await setup(t);
  for (const kind of ["pay", "delete", "publish", "sign-in", "plan"]) await assert.rejects(session.requestTask(kind, "x", ["click Add"]), /only for confirm system/);
  mac.panel = null;
  await assert.rejects(session.requestTask("system", "x", ["click Add"]), /system settings/);
  Object.assign(mac.main(), { app: "Notes", appId: "com.apple.Notes" });
  await assert.rejects(session.requestTask("system", "x", ["click Add"]), /system settings/);
  const supervised = await setup(t, {}, { mode: "supervised" });
  await assert.rejects(supervised.session.requestTask("system", "x", ["click Add"]), /Supervised mode/);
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

// Each of these comes after "open-files Add", with "type" still to do. act: what happens; next: what the agent then tries.
const SHOWN_LATER = {
  "a second file window": ["window", ({ mac }) => mac.show({ ...SHEET, id: 9 })],
  "an alert": ["window", ({ mac }) => mac.show(ALERT)],
  "a new button in the file window": ["dialog", ({ mac }) => mac.stack.at(-1).controls.push(button("Erase", 1, 1))],
  "a second button of a known name": ["dialog", ({ mac }) => mac.stack.at(-1).controls.push(button("Open", 1, 1))],
  "another panel": ["panel", ({ mac }) => { mac.panel = "com.apple.Users"; }],
  "a panel that cannot be identified": ["unreadable", ({ mac }) => { mac.panel = null; }],
  "a window read in part": ["unreadable", ({ mac }) => { mac.page = { isPartial: true, note: "Part of this window could not be read." }; }],
  "a password field": ["password", ({ mac }) => mac.stack.at(-1).controls.push({ ...field("Password", 5, 5), type: "password" })],
  "the system asking for a password": ["password", ({ mac }) => { mac.isAsked = true; }],
  "a choice to shut down": ["power", ({ mac }) => { mac.isPower = true; }],
  "two minutes": ["time", ({ mac }) => { mac.aheadMs = 2 * MINUTE_MS + 1; }],
  "the panel closed": ["panel", ({ mac }) => mac.stack.shift()],
};
for (const [what, [reason, change]] of Object.entries(SHOWN_LATER)) {
  test(`it ends: ${what}`, async (t) => {
    const it = await setup(t);
    const card = await it.approve(FILES);
    assert.equal((await it.click("Add")).task.isOver, false);
    change(it);
    await assert.rejects(it.type(PATH));
    assert.equal(it.ended()?.reason, reason);
    assert.equal(it.ended().approval, card.id);
    assert.deepEqual(it.mac.done, ["click Add"]);
    assert.equal(it.session.task.isLive(), false);
  });
}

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

const STEP_GOES_WRONG = {
  "an alert instead of the file window": ["dialog", { Add: (mac) => mac.show(ALERT) }, FILES, 1],
  "no file window": ["noFiles", { Add: () => {} }, FILES, 1],
  "a field that holds something else": ["value", { type: (text, mac) => { mac.value = `${text}js`; mac.show(PATH_BOX); } }, FILES, 2],
  "a path box that comes with a button": ["window", { type: (text, mac) => { mac.value = text; mac.show({ ...PATH_BOX, controls: [...PATH_BOX.controls, button("Go", 1, 1)] }); } }, FILES, 2],
  "a new text in the panel": ["text", { Remove: (mac) => { mac.main().text += "\nThis app will stop working"; } }, ["click Remove", "click Add"], 1],
  "a file in the list that was not the one typed": ["text", { Open: (mac) => { mac.close(); mac.main().text += "\npython"; } }, FILES, 4],
};
for (const [what, [reason, on, steps, count]] of Object.entries(STEP_GOES_WRONG)) {
  test(`it ends right after the step: ${what}`, async (t) => {
    const it = await setup(t, on);
    await it.approve(steps);
    let last;
    for (const line of steps.slice(0, count)) last = await run(it, line).catch((error) => ({ error }));
    assert.equal(it.ended()?.reason, reason);
    assert.ok(last.error || last.task.isOver);
    if (steps[count]) await assert.rejects(run(it, steps[count]));
    assert.equal(it.mac.done.filter((line) => /^(click|press)/.test(line)).length, steps.slice(0, count).filter((line) => !line.startsWith("type")).length);
  });
}

test("the field is read again before the Enter that uses it", async (t) => {
  const it = await setup(t);
  await it.approve(FILES);
  await it.click("Add");
  await it.type(PATH);
  it.mac.value = "/etc";
  await assert.rejects(it.press("Enter"), /Nothing was done.*exactly what was to be typed/);
  assert.equal(it.mac.done.includes("press Enter"), false);
});

test("file names nobody announced are no surprise in the file window, and looking ends nothing", async (t) => {
  const it = await setup(t);
  await it.approve(FILES);
  await it.click("Add");
  it.mac.stack.at(-1).text += "\nholiday.png\npython3";
  await it.session.act("agent", { type: "read" });
  await it.session.act("agent", { type: "windows" });
  assert.equal((await it.type(PATH)).task.isOver, false);
});

test("a step that fails in the middle is not tried again, and the approval stays with its own session", async (t) => {
  const it = await setup(t, { Add: () => { throw new Error("the helper let go"); } });
  await it.approve(FILES);
  await assert.rejects(it.click("Add"), /let go/);
  assert.equal(it.ended().reason, "failed");
  await assert.rejects(it.click("Add"), NEEDS_CARD);
  const [mine, other] = [await setup(t), await setup(t)];
  await mine.approve(FILES);
  await assert.rejects(other.click("Add"), NEEDS_CARD);
  assert.equal(mine.session.task.isLive(), true);
});

test("noyau-screen sends each step as it was written", async (t) => {
  let sent = null;
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (part) => { body += part; }).on("end", () => {
      if (request.method === "POST") sent = JSON.parse(body);
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ id: "confirm-1", kind: "system", status: request.method === "POST" ? "pending" : "approved" }));
    });
  });
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const script = fileURLToPath(new URL("../../../scripts/noyau-screen.mjs", import.meta.url));
  await promisify(execFile)(process.execPath, [script, "confirm", "system", "Let node read", "--timeout", "1", "--steps", ...FILES], { env: { ...process.env, NOYAU_AGENT_TOKEN: "test", NOYAU_SESSION_ID: "noyau-agent-own", NOYAU_API_URL: `http://127.0.0.1:${server.address().port}` } });
  assert.deepEqual(sent, { kind: "system", summary: "Let node read", steps: FILES });
});
