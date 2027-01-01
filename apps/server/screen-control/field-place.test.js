// SPDX-License-Identifier: AGPL-3.0-only
// On the real screen a value goes into a field of the entry's own site, frames included, and a code only where the reader of the field is proven.
import test from "node:test";
import assert from "node:assert/strict";
import { siteRefusal } from "../mission-browser/fill-site.js";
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
