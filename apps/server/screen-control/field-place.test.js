// SPDX-License-Identifier: AGPL-3.0-only
// On the real screen a value goes into a field of the entry's own site, frames included, and a code only where the reader of the field is proven.
import test from "node:test";
import assert from "node:assert/strict";
import { ComputerTab } from "../computer-tab.js";
import { siteRefusal } from "../mission-browser/fill-site.js";
import { macosDriver } from "./drivers/macos.js";
import { ScreenSession } from "./session.js";

const PAGE = "https://www.shop.example";
const PAY = "https://pay.example";
const assertPlace = (url) => { const refusal = url ? siteRefusal({ service: "SHOP", url: "shop.example" }, url) : "no address"; if (refusal) throw new Error(refusal); };

async function sessionOn(t, { field = null, isProven = true, url = `${PAGE}/login`, isReader = true, ...extra } = {}) {
  const seen = [];
  const session = await new ScreenSession({ sessionId: "noyau-agent-own", mode: "autonomous", driver: {
    open: async () => {}, close: () => {}, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false, isPasswordFocused: async () => true,
    pointer: async () => ({ x: 10, y: 10 }), move: async () => { seen.push("move"); }, button: async () => {}, wheel: async () => {}, press: async () => {}, type: async () => { seen.push("type"); }, releaseAll: async () => {},
    windows: async () => [{ id: 1, title: "Shop", app: "Google Chrome", x: 0, y: 0, width: 1280, height: 800, isActive: true }], focusWindow: async () => true, readPage: async () => ({ url, controls: [] }),
    ...(isReader ? { focusedField: async () => { if (field instanceof Error) throw field; return field; }, isFieldProven: async () => isProven } : {}), ...extra,
  } }).start();
  t.after(() => session.close());
  const attempt = async (options) => {
    seen.length = 0;
    const error = await session.fillSecretAt({ x: 300, y: 300 }, "482913", { assertPlace, ...options }).then(() => null, (reason) => reason);
    return { statusCode: error?.statusCode ?? 200, isTyped: seen.includes("type"), isMoved: seen.includes("move"), message: error?.message || "" };
  };
  return { session, code: () => attempt({ isCode: true }), password: () => attempt({ isPasswordOnly: true }) };
}
const line = (...sites) => ({ kind: "line", sites });

test("a code: one line, and every document around it on the entry's site, or nothing", async (t) => {
  for (const [field, status, name] of [
    [line(PAGE), 200, "a field of the page"],
    [line(PAGE, PAGE), 200, "a frame of the same site"],
    [line("https://login.shop.example", PAGE), 200, "a frame on the entry's own domain"],
    [{ kind: "number", sites: [PAGE] }, 200, "a number field"],
    [line(PAY, PAGE), 403, "a frame of another site"],
    [line(PAGE, PAY, PAGE), 403, "the site itself inside a frame of another one"],
    [line("about:", PAGE), 403, "a frame without an address"],
    [line("http://www.shop.example", PAGE), 403, "a frame without https"],
    [{ kind: "area", sites: [PAGE] }, 403, "a text area or an editor"],
    [{ kind: "search", sites: [PAGE] }, 403, "a search"],
    [{ kind: "other", sites: [PAGE] }, 403, "a button"],
    [line("https://login.shop.example"), 409, "another page than the one read"],
    [line(), 409, "outside the page"],
    [{ kind: "line" }, 409, "an answer without its sites"],
    [null, 409, "nothing focused"],
    [new Error("The page around the focused field could not be read."), 409, "an unreadable step"],
  ]) {
    const { code } = await sessionOn(t, { field });
    const { statusCode, isTyped, message } = await code();
    assert.deepEqual([statusCode, isTyped], [status, status === 200], `${name}: ${message}`);
  }
  const { code } = await sessionOn(t, { field: line(PAY), url: `${PAY}/` });
  assert.deepEqual([(await code()).isTyped], [false], "one line on another site: the kind never replaces the site");
});

test("a code: nothing moves in a browser that is not proven, and nothing is typed when the browser changes on the way", async (t) => {
  for (const options of [{ isProven: false }, { isReader: false }]) {
    const { statusCode, isTyped, isMoved, message } = await (await sessionOn(t, { field: line(PAGE), ...options })).code();
    assert.deepEqual([statusCode, isTyped, isMoved], [409, false, false]);
    assert.match(message, /in this browser/);
  }
  let asked = 0;
  const { code } = await sessionOn(t, { field: line(PAGE), isFieldProven: async () => { asked += 1; return asked === 1; } });
  assert.deepEqual([(await code()).isTyped, asked], [false, 2]);
  const unsure = await sessionOn(t, { field: line(PAGE), isFieldProven: async () => { throw new Error("gone"); } });
  assert.deepEqual([(await unsure.code()).statusCode, (await unsure.password()).statusCode], [503, 503], "a browser that cannot be told is a refusal");
  const { session } = await sessionOn(t, { field: line(PAGE) });
  await assert.rejects(session.fillSecretAt(null, "482913", { isCode: true }), { statusCode: 409 }, "a code without a site to hold it to");
});

test("a password: never into another site's frame; unread is a refusal where the reader is proven, as before elsewhere", async (t) => {
  const password = (...sites) => ({ kind: "password", sites });
  for (const [options, isTyped, name] of [
    [{ field: password(PAGE) }, true, "proven, on the page"],
    [{ field: password(PAY, PAGE) }, false, "proven, another site's frame"],
    [{ field: null }, false, "proven, unread"],
    [{ field: password(PAY, PAGE), isProven: false }, false, "not proven, another site's frame seen"],
    [{ field: null, isProven: false }, true, "not proven, unread"],
    [{ field: new Error("unread"), isProven: false }, true, "not proven, failed"],
    [{ isReader: false }, true, "a system without this reader"],
  ]) assert.equal((await (await sessionOn(t, options)).password()).isTyped, isTyped, name);
});

test("the tab hands the code down with its site, and no Mac browser is proven yet", async (t) => {
  const given = [];
  const screen = (isProven) => ({ isFieldProven: async () => isProven, fillSecretAt: async (_point, _value, options) => { given.push(options); } });
  const tab = (isProven) => { const made = new ComputerTab({ sessionId: "agent-1", profileId: "owner", url: PAGE, now: Date.now, screenControl: { get: () => null } }); made.session = async () => screen(isProven); t.after(() => made.stop()); return made; };
  await assert.rejects(tab(false).typeSecret("agent", null, "482913", { isCode: true, assertPlace }), { statusCode: 409 });
  assert.equal(given.length, 0);
  await tab(true).typeSecret("agent", null, "482913", { isCode: true, assertPlace, note: "SHOP" });
  assert.deepEqual(given, [{ isPasswordOnly: false, isCode: true, assertPlace, note: "SHOP" }]);
  // No helper is started: the answer does not depend on the screen.
  assert.equal(await macosDriver({ command: "/nonexistent" }).isFieldProven(), false);
});
