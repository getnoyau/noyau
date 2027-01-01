// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { readProjectFile } from "../apps/web/src/project-file-transport.js";

test("authenticated preview uses actual bytes and profile headers", async () => {
 let options;
 const blob = await readProjectFile("/api/projects/p/files/photo.png?inline=1", { headers: { "x-noyau-profile": "p" }, fetcher: async (_url, value) => { options = value; return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } }); } });
 assert.equal(options.credentials, "include"); assert.equal(options.headers["x-noyau-profile"], "p"); assert.equal(blob.type, "image/png"); assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [1, 2, 3]);
 await assert.rejects(readProjectFile("/x", { fetcher: async () => new Response("", { status: 403 }) }), /403/);
});
