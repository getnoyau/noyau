// SPDX-License-Identifier: AGPL-3.0-only
// The made-up pages at plain addresses, for a browser that cannot be told where to find the sites' names.
import assert from "node:assert/strict";
import test from "node:test";
import { checkDocument, expectedLines } from "./contract.js";
import { COMMENTS, POSTS, TITLES, shownName, startSite } from "./site.js";

test("the plain addresses give the pages of each site, their buttons and their answers, apart", async (t) => {
  const site = await startSite();
  t.after(() => site.stop());
  const get = async (address, path = "") => (await fetch(new URL(path || address, address))).text();
  for (const network of Object.keys(POSTS)) {
    const address = site.plain[network];
    assert.ok(address.startsWith("http://127.0.0.1:") && POSTS[network].endsWith(new URL(address).pathname + new URL(address).search));
    const page = await get(address);
    assert.ok(page.includes(`- ${TITLES[network]}</title>`) && page.includes(shownName(network, COMMENTS[0].author)), network);
    assert.ok(!page.includes("https://"), "no link leads out of this computer");
    const body = JSON.stringify({ of: 0, author: "acme", text: network });
    const answers = await (await fetch(new URL("/made-up/answer", address), { method: "POST", body })).json();
    assert.deepEqual(answers.map(({ text }) => text), [network]);
    assert.ok((await get(address, network === "instagram" ? "/acme/" : "/@acme")).includes("<title>acme</title>"));
  }
  site.kind = "named";
  assert.ok((await get(site.plain.youtube)).includes("Edit note <span contenteditable>"));
  site.kind = "long";
  assert.ok((await get(site.plain.youtube)).includes("Comment number 100 "));
});

test("the check holds the reader to the address that was opened", () => {
  const address = "http://127.0.0.1:4567/watch?v=abc123DEF45";
  const documentAt = (url) => ({
    url, hasGap: false, isTruncated: false, lines: [...expectedLines("youtube").map(([kind, text]) => ({ kind, text }))],
    fields: [{ label: "Search", isFilled: true }],
    links: COMMENTS.flatMap(({ author, date }, index) => [{ label: `@${author}`, href: `${new URL(url).origin}/@${author}` }, { label: date, href: `${new URL(url).origin}/watch?v=abc123DEF45&lc=c${index}` }]),
  });
  const places = expectedLines("youtube").filter(([kind]) => kind === "button").map(([, label]) => ({ label, isShown: false }));
  checkDocument("youtube", documentAt(address), { places, address });
  checkDocument("youtube", documentAt(POSTS.youtube), { places });
  assert.throws(() => checkDocument("youtube", documentAt(address), { places }), /whole address/);
  assert.throws(() => checkDocument("youtube", documentAt(POSTS.youtube), { places, address }), /whole address/);
});
