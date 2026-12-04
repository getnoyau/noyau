// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { isReadableVideo, readVideo } from "../apps/server/video-reader.js";

test("video captions are bounded and the subprocess is restricted to supported platforms", async () => {
  assert.equal(isReadableVideo("https://www.youtube.com/watch?v=123"), true);
  assert.equal(isReadableVideo("https://www.tiktok.com/@test/video/123"), true);
  assert.equal(isReadableVideo("https://www.instagram.com/reel/ABC123/"), true);
  assert.equal(isReadableVideo("https://youtube.com.evil.example/"), false);
  assert.equal(isReadableVideo("https://instagram.com.evil.example/reel/ABC123/"), false);
  let args;
  const run = async (_bin, argv) => { args = argv; return { stdout: JSON.stringify({ title: "Vidéo", description: "Description", subtitles: { fr: [{ ext: "vtt", url: "https://captions.example/sub" }] } }) }; };
  const fetchImpl = async () => new Response("WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nPremière phrase\n");
  const data = await readVideo("https://www.youtube.com/watch?v=123", { run, fetchImpl });
  assert.equal(data.transcript, "Première phrase");
  assert.ok(args.includes("--ignore-config"));
  assert.ok(args.includes("--skip-download"));
  await assert.rejects(readVideo("https://example.com/", { run, fetchImpl }), /Unsupported video platform/);
});
