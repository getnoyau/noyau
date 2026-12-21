// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { onItem } from "../packages/plugin-sdk/page.js";

// A page and its Noyau: `items` are handed out one by one, `sent` keeps what the page posted.
function fakePage(items) {
  const listeners = new Set();
  const sent = [];
  const page = { addEventListener: (_type, listen) => listeners.add(listen), removeEventListener: (_type, listen) => listeners.delete(listen) };
  const deliver = (data) => { for (const listen of [...listeners]) listen({ source: page.parent, data }); };
  page.parent = { postMessage: (message) => { sent.push(message); setImmediate(() => deliver({ type: "noyau:result", id: message.id, result: message.type === "noyau:item" ? items.shift() ?? null : true })); } };
  return { page, sent, deliver, listeners };
}
const settle = async () => { for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => { setImmediate(resolve); }); };

test("the page gets the link id with its params, confirms what it shows, and leaves notifications alone", async () => {
  const items = [{ link: "calendar", params: {} }];
  const { page, sent, deliver, listeners } = fakePage(items);
  const shown = [];
  const stop = onItem(async (item) => { shown.push(item); return item.link === "calendar" ? "Calendar" : undefined; }, { page });
  await settle();
  assert.deepEqual(shown, [{ link: "calendar", params: {} }]);
  assert.deepEqual(sent.map(({ id: _id, ...message }) => message), [{ type: "noyau:item" }, { type: "noyau:opened", link: "calendar", showing: "Calendar" }]);

  items.push("project/post-1", { link: "trends", params: {} });
  deliver({ type: "noyau:item" });
  await settle();
  deliver({ type: "noyau:item" });
  await settle();
  assert.deepEqual(shown.slice(1), ["project/post-1", { link: "trends", params: {} }]);
  assert.equal(sent.filter(({ type }) => type === "noyau:opened").length, 1, "a string item or an unfollowed link confirms nothing");
  stop();
  assert.equal(listeners.size, 0);
});
