// SPDX-License-Identifier: AGPL-3.0-only
// Clicking a control of any application by the text it shows.
import test from "node:test";
import assert from "node:assert/strict";
import { ScreenSession } from "./session.js";

const control = (label, x, y, over = {}) => ({ tag: "button", type: "", label, x, y, width: 80, height: 20, ...over });

async function open(t, controls, { mode = "autonomous", ...over } = {}) {
  const driver = {
    clicks: [], at: null, shade: 0, page: { title: "Note 1", url: "", text: "", controls },
    open: async () => {}, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false, pointer: async () => driver.at || { x: 1, y: 1 },
    releaseAll: async () => {}, close: () => {}, isPasswordFocused: async () => false, press: async () => {}, type: async () => {}, wheel: async () => {},
    move: async (point) => { driver.at = point; }, button: async (_name, isDown) => { if (isDown) { driver.clicks.push([driver.at.x, driver.at.y]); driver.shade = 200 - driver.shade; } },
    capture: async (area) => { const widthPx = area?.width || 1280; const heightPx = area?.height || 800; return { widthPx, heightPx, data: Buffer.alloc(widthPx * heightPx * 4, driver.shade) }; },
    windows: async () => [{ id: 1, title: "Note 1", app: "editor", x: 0, y: 0, width: 1280, height: 800, isActive: true }],
    readPage: async () => driver.page, ...over,
  };
  const session = await new ScreenSession({ sessionId: "agent", driver, mode }).start();
  t.after(() => session.close());
  return { driver, session };
}

test("the control that shows the text is clicked at its centre, the exact text first", async (t) => {
  const { driver, session } = await open(t, [control("New Window", 300, 100), control("New", 100, 100), control("Renew", 500, 100)]);
  const step = await session.clickNamed("new");
  assert.deepEqual([driver.clicks, step.action, step.control], [[[100, 100]], "click", { tag: "button", label: "New" }]);
  await session.clickNamed("New W");
  assert.deepEqual(driver.clicks.at(-1), [300, 100]);
});

test("two controls with the same text: an open menu wins, otherwise nothing is clicked and their places are given", async (t) => {
  const { driver, session } = await open(t, [control("New", 100, 100), control("New", 300, 200, { tag: "menuitem", inMenu: true })]);
  await session.clickNamed("New");
  assert.deepEqual(driver.clicks, [[300, 200]]);
  driver.page.controls = [control("Delete", 100, 100), control("Delete", 300, 200)];
  await assert.rejects(session.clickNamed("Delete"), /2 controls match "Delete": \[button\] Delete at 100 100 ; \[button\] Delete at 300 200\. Click the right one by its place/);
  assert.equal(driver.clicks.length, 1);
});

test("a list of the browser open over the page is closed before a click behind it; its own entries are clicked as they are", async (t) => {
  const behind = [control("I accept the terms", 179, 310, { tag: "input" }), control("Noyau Shop Paris", 229, 318, { tag: "listitem", inBrowserList: true })];
  const keys = [];
  const { driver, session } = await open(t, behind, { press: async (key) => { keys.push(key); if (keys.length === 1) driver.page = { ...driver.page, controls: behind.slice(0, 1), hasOpenList: false }; } });
  driver.page.hasOpenList = true;
  await session.clickNamed("Noyau Shop Paris");
  assert.deepEqual([keys, driver.clicks], [[], [[229, 318]]]);
  await session.clickNamed("I accept the terms");
  assert.deepEqual([keys, driver.clicks.at(-1)], [["Escape"], [179, 310]]);
  driver.page.hasOpenList = true;
  await assert.rejects(session.clickNamed("I accept the terms"), /stays open over the page and may hide "I accept the terms": nothing was clicked/);
  assert.deepEqual([keys.length, driver.clicks.length], [2, 2]);
  driver.page.controls = [control("Step two", 229, 318, { tag: "listitem" })];
  await assert.rejects(session.clickNamed("Step two"), /may hide "Step two"/, "an entry of the page's own list can be hidden as well");
});

test("a menu that has just opened is waited for; what is not there is said, with what is", async (t) => {
  const { driver, session } = await open(t, [control("File", 20, 10)]);
  setTimeout(() => { driver.page.controls = [control("File", 20, 10), control("New", 40, 60)]; }, 500);
  await session.clickNamed("New");
  assert.deepEqual(driver.clicks, [[40, 60]]);
  await assert.rejects(session.clickNamed("Print"), /No control shows "Print" in the window in front \(Note 1\)\. It has: File \| New\./);
  driver.page = { title: "Files", controls: [], withoutPlaces: true, note: "This application (GTK 4) gives wrong places." };
  await assert.rejects(session.clickNamed("Open"), /GTK 4/);
});

test("a window that was only partly read is read again, then nothing is clicked by name", async (t) => {
  const { driver, session } = await open(t, [control("New", 100, 100)]);
  const partly = { ...driver.page, isPartial: true, note: "This window was only partly read." };
  const whole = { ...driver.page, controls: [control("New", 100, 100), control("New", 300, 200, { tag: "menuitem", inMenu: true })] };
  const pages = [partly, whole];
  driver.readPage = async () => pages.shift();
  await session.clickNamed("New");
  assert.deepEqual(driver.clicks, [[300, 200]], "the entry that was missing at first is the one meant");
  let reads = 0;
  driver.readPage = async () => { reads += 1; return partly; };
  await assert.rejects(session.clickNamed("New"), /only partly read\. Nothing was clicked: "New" may be in the part that is missing/);
  assert.deepEqual([reads, driver.clicks.length], [2, 1]);
});

test("what has no place (an open popover) is never swapped for a control behind it with the same text", async (t) => {
  const { driver, session } = await open(t, [control("Save", 100, 100), control("Close", 300, 100)]);
  Object.assign(driver.page, { unplaced: ["Save", "Discard"], note: "A bubble is open: find it on a screenshot." });
  for (const label of ["Save", "Discard"]) await assert.rejects(session.clickNamed(label), (error) => error.statusCode === 409 && error.message.startsWith("A bubble is open: find it on a screenshot. Nothing was clicked") && error.message.includes(`"${label}"`));
  assert.deepEqual(driver.clicks, []);
  // A better match that has a place is the one meant.
  driver.page.unplaced = ["Close all tabs"];
  await session.clickNamed("Close");
  assert.deepEqual(driver.clicks, [[300, 100]]);
});

test("a busy window: the agent reads the first 150 controls and is told, a click by name looks in all of them", async (t) => {
  const { driver, session } = await open(t, [...Array.from({ length: 400 }, (_, index) => control(`Row ${index}`, 100, 100)), control("New", 300, 700)]);
  const { page } = await session.act("agent", { type: "read" });
  assert.equal(page.controls.length, 150);
  assert.match(page.note, /first 150 of 401 controls/);
  await session.clickNamed("New");
  assert.deepEqual(driver.clicks, [[300, 700]]);
  driver.page.controls.push(control("New", 500, 700));
  await assert.rejects(session.clickNamed("New"), /2 controls match "New"/);
});

test("an older screenshot does not stop a click on a control that was just read", async (t) => {
  const { driver, session } = await open(t, [control("File", 100, 100), control("New", 100, 140)]);
  await session.screenshot();
  await session.clickNamed("File");
  await session.clickNamed("New");
  await session.act("agent", { type: "read" });
  await session.act("agent", { type: "click", x: 100, y: 140, fromShot: true });
  assert.equal(driver.clicks.length, 3);
  await assert.rejects(session.act("agent", { type: "click", x: 100, y: 140, fromShot: true }), /screen changed under the target/);
});

test("the approvals stay: signing in needs the card, and Supervised shows the click once", async (t) => {
  const signIn = await open(t, [control("Password", 100, 60, { tag: "input", type: "password" }), control("Sign in", 100, 100)]);
  await assert.rejects(signIn.session.clickNamed("Sign in"), /confirmation first \(sign-in\)/);
  assert.deepEqual(signIn.driver.clicks, []);
  const { id } = signIn.session.requestConfirm("sign-in", "Sign in");
  signIn.session.answerConfirm(id, true);
  await signIn.session.clickNamed("Sign in");
  assert.equal(signIn.driver.clicks.length, 1);

  const supervised = await open(t, [control("File", 20, 10)], { mode: "supervised" });
  await assert.rejects(supervised.session.clickNamed("File"), /show your plan first/);
  supervised.session.planApproved = true;
  const labels = [];
  supervised.session.subscribe((type, state) => { if (type === "state" && state.pendingStop && labels.at(-1) !== state.pendingStop.label) labels.push(state.pendingStop.label); });
  await supervised.session.clickNamed("File");
  assert.deepEqual([labels, supervised.driver.clicks.length], [['click "File"'], 1]);
});

test("a protected window is neither read nor clicked", async (t) => {
  const { driver, session } = await open(t, [control("Copy", 20, 10)], { windows: async () => [{ id: 1, title: "KeePassXC - Passwords.kdbx", app: "keepassxc", x: 0, y: 0, width: 1280, height: 800, isActive: true }] });
  await assert.rejects(session.clickNamed("Copy"), { statusCode: 403 });
  assert.deepEqual(driver.clicks, []);
});

test("the caller's refusal is asked again after the 3 seconds, for a click by place or by text, and after each Enter of a text", async (t) => {
  let isRefused = false;
  const recheck = async () => { if (isRefused) throw new Error("only for reading"); };
  const typed = [];
  const { driver, session } = await open(t, [control("Reply", 100, 100)], { mode: "supervised", type: async (part) => { typed.push(part); if (part === "\n") isRefused = true; } });
  session.planApproved = true;
  session.stopWindow.run = async () => { isRefused = true; return false; };
  await assert.rejects(session.clickNamed("Reply", { recheck }), /only for reading/);
  isRefused = false;
  await assert.rejects(session.act("agent", { type: "click", x: 100, y: 100 }, { recheck }), /only for reading/);
  assert.deepEqual(driver.clicks, []);
  isRefused = false;
  session.stopWindow.run = async () => false;
  await assert.rejects(session.act("agent", { type: "type", text: "address\nmore" }, { recheck }), /only for reading/);
  assert.deepEqual(typed, ["address", "\n"]);
});

test("the browser windows shown: one that the accessibility service misses counts, without an address", async (t) => {
  const window = (title, over = {}) => ({ id: title, title, app: "Google-chrome", x: 0, y: 0, width: 1280, height: 800, isActive: false, ...over });
  const [mail, video] = [{ title: "Mail", url: "https://mail.example.com/" }, { title: "Video", url: "https://www.youtube.com/watch?v=1" }];
  const urls = async (listed, windows) => {
    const { session } = await open(t, [], { chromeWindows: async () => listed, windows: async () => windows });
    return (await session.shownBrowsers())?.map(({ url }) => url) ?? null;
  };
  assert.deepEqual(await urls([mail, video], [window("Mail"), window("Video"), window("Notes", { app: "gedit" })]), [mail.url, video.url]);
  assert.deepEqual(await urls([mail], [window("Mail"), window("Video", { app: "firefox" })]), [mail.url, ""], "missed");
  assert.deepEqual(await urls([mail], [window("Mail"), window("Video", { isMinimized: true })]), [mail.url], "a minimised one is out of reach");
  assert.deepEqual(await urls([mail], [window("Mail", { isMinimized: true }), window("Video")]), [mail.url, ""], "the one listed is the minimised one");
  assert.deepEqual(await urls([], [window("Notes", { app: "gedit" })]), []);
  assert.deepEqual(await urls([], [window("Video")]), [""]);
  const { session } = await open(t, [], { chromeWindows: async () => [mail], windows: async () => { throw new Error("silent"); } });
  assert.equal(await session.shownBrowsers(), null);
  assert.equal(await (await open(t, [])).session.shownBrowsers(), null, "no accessibility service");
});
