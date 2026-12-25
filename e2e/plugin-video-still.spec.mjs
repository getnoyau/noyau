// SPDX-License-Identifier: AGPL-3.0-only
// The still of a project video, drawn by real browsers from real files. The other tests use a stand-in for this part.
import { createReadStream, readFileSync, statSync } from "node:fs";
import http from "node:http";
import { chromium, expect, test, webkit } from "@playwright/test";

const FILES = { "h264.mp4": "video/mp4", "h264.mov": "video/quicktime", "hevc.mov": "video/quicktime" };
const at = (name) => new URL(`./fixtures/video/${name}`, import.meta.url);
let server;
let origin;

// The page, the module and the two addresses it asks for, with the byte ranges a video player needs.
test.beforeAll(async () => {
  server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    if (pathname === "/") { response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><body></body>"); return; }
    if (pathname === "/video-still.js") { response.writeHead(200, { "content-type": "text/javascript" }).end(readFileSync(new URL("../apps/web/src/plugins/video-still.js", import.meta.url))); return; }
    const name = pathname.split("/").at(-1);
    if (!FILES[name]) { response.writeHead(404).end(); return; }
    const { size } = statSync(at(name));
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || "");
    const [start, end] = range ? [Number(range[1]), Number(range[2] || size - 1)] : [0, size - 1];
    response.writeHead(range ? 206 : 200, { "content-type": FILES[name], "accept-ranges": "bytes", "content-length": end - start + 1, ...(range ? { "content-range": `bytes ${start}-${end}/${size}` } : {}) });
    createReadStream(at(name), { start, end }).pipe(response);
  });
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(async () => { server?.closeAllConnections(); await new Promise((resolve) => { server.close(resolve); }); });

for (const engine of [chromium, webkit]) {
  test(`stills of real MP4 and MOV files in ${engine.name()}: the picture, or nothing when it cannot be read`, async () => {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage();
      await page.goto(origin);
      const stills = await page.evaluate(async (names) => {
        const { projectVideoStill } = await import("/video-still.js");
        const read = async (name) => {
          const still = await projectVideoStill(async () => ({ grant: "g" }), "atlas", name);
          if (!still) return null;
          const image = new Image();
          image.src = still;
          await image.decode();
          const canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 });
          const pen = canvas.getContext("2d");
          pen.drawImage(image, 0, 0, 1, 1);
          return { size: [image.naturalWidth, image.naturalHeight], color: [...pen.getImageData(0, 0, 1, 1).data] };
        };
        const found = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await read(name)])));
        return { ...found, left: document.querySelectorAll("video").length };
      }, [...Object.keys(FILES), "gone.mp4"]);
      expect(stills["gone.mp4"]).toBeNull();
      expect(stills.left, "the reader leaves the page").toBe(0);
      for (const name of Object.keys(FILES)) {
        // HEVC, what an iPhone records: read by WebKit, and only by some Chromium browsers.
        if (name === "hevc.mov" && engine === chromium && !stills[name]) continue;
        expect(stills[name]?.size, name).toEqual([270, 480]);
        // The clips are plain violet, #7c3aed.
        [124, 58, 237].forEach((value, index) => expect(Math.abs(stills[name].color[index] - value), `${name} ${stills[name].color}`).toBeLessThan(25));
      }
    } finally { await browser.close(); }
  });
}
