// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { tr } from "../apps/web/src/i18n.js";
import { saveAndShareRelease } from "../apps/web/src/native-release-download.js";
test("native download rejects bad names and HTTP failures", async () => {
 const options = { fetcher: async () => new Response("no", { status: 404 }), writeFile: async () => { throw Error("unexpected"); }, share: async () => {} };
 await assert.rejects(saveAndShareRelease({ ...options, filename: "../secrets.apk", url: "https://example.com" }), { message: tr("native.invalidAppFileName") });
 await assert.rejects(saveAndShareRelease({ ...options, filename: "noyau-x.apk", url: "https://example.com" }), /404/);
});

test("missing or incomplete local files are never handed to share", async () => {
 const base = { url: "https://example.com/file", filename: "noyau-x.apk", fetcher: async () => new Response(new Uint8Array([80,75,3,4])), writeFile: async () => ({ uri: "file:///cache/x" }), share: async () => { throw Error("must not share"); } };
 await assert.rejects(saveAndShareRelease({ ...base, statFile: async () => { throw Error("absent"); } }), { message: tr("native.localFileCheckFailed", "absent") });
 await assert.rejects(saveAndShareRelease({ ...base, statFile: async () => ({ size: 2 }) }), { message: tr("native.incompleteLocalFileTryDownload") });
});
