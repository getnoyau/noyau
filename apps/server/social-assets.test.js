// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { accountPlan, NETWORKS } from "../../packages/shared/social-account.js";
import { sourceLocator } from "../../scripts/noyau-social.mjs";
import { DEFAULT_SOURCE, NOYAU_LOGO, generateImages, listSocialAssets, rasterizer, renderAssets, renderOne, sampleColors } from "./social-assets.js";

const values = { brand: "Rockets", email: "rockets@example.com", bio: "Rockets for everyone.", avatar: "logo.svg" };
const size = async (file) => { const meta = await sharp(file).metadata(); return [meta.format, meta.width, meta.height]; };

test("the renderer writes every network's avatar, banner and generated variants at their exact upload sizes", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-social-render-"));
  const raster = await rasterizer();
  try {
    await fs.writeFile(path.join(dir, "logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#ff5500"/></svg>');
    for (const [network, spec] of Object.entries(NETWORKS)) {
      const plan = accountPlan(network, values);
      const files = await renderAssets(plan, { projectRoot: dir, outDir: path.join(dir, "out", network) });
      assert.deepEqual(files.map((file) => [file.kind, file.width, file.height]), [["avatar", spec.avatar.width, spec.avatar.height], ...(spec.banner ? [["banner", spec.banner.width, spec.banner.height]] : [])], network);
      for (const file of files) assert.deepEqual(await size(file.file), ["png", file.width, file.height], `${network} ${file.kind}`);
      for (const kind of spec.banner ? ["avatar", "banner"] : ["avatar"]) {
        const variants = await generateImages(plan, { projectRoot: dir, kind, seed: 2, raster });
        assert.equal(variants.length, 3);
        for (const item of variants) assert.deepEqual(await size(item.file), ["png", (spec[kind]).width, (spec[kind]).height], `${network} generated ${kind}`);
      }
    }
    await assert.rejects(generateImages(accountPlan("instagram", values), { projectRoot: dir, kind: "banner", raster }), /no banner/);
    const one = await renderOne(accountPlan("linkedin", values), { projectRoot: dir, kind: "banner", variant: 2, seed: 9, tagline: "Up", outDir: path.join(dir, "one") });
    assert.deepEqual(await size(one.file), ["png", 1128, 191]);
  } finally { await raster.close(); await fs.rm(dir, { recursive: true, force: true }); }
});

test("a finished avatar or banner made for one network is fitted to another, and listed for reuse", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-social-reuse-"));
  try {
    const xDir = path.join(dir, ".noyau", "social", "x");
    await fs.mkdir(xDir, { recursive: true });
    await sharp({ create: { width: 400, height: 400, channels: 3, background: "#ff0000" } }).png().toFile(path.join(xDir, "x-avatar.png"));
    await sharp({ create: { width: 1500, height: 500, channels: 3, background: "#00ff00" } }).png().toFile(path.join(xDir, "x-banner.png"));
    await fs.writeFile(path.join(dir, "logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#000"/></svg>');
    assert.deepEqual((await listSocialAssets(dir)).map((item) => item.kind), ["avatar", "banner"]);
    const plan = accountPlan("youtube", { ...values, avatar: ".noyau/social/x/x-avatar.png", banner: ".noyau/social/x/x-banner.png" });
    const [avatar, banner] = await renderAssets(plan, { projectRoot: dir, outDir: path.join(dir, "yt") });
    assert.deepEqual(await size(avatar.file), ["png", 800, 800]);
    assert.deepEqual(await size(banner.file), ["png", 2560, 1440]);
    // The X banner sits in YouTube's safe area: its center keeps the X banner's own color.
    const { data } = await sharp(banner.file).extract({ left: 1280, top: 720, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([...data.slice(0, 3)], [0, 255, 0]);
    assert.equal(accountPlan("instagram", { banner: ".noyau/social/x/x-banner.png" }).assets.bannerSource, null, "no banner where the network has none");
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("the logo's colors drive the palette", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-social-colors-"));
  try {
    await fs.writeFile(path.join(dir, "logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="7" fill="#1d4ed8"/><rect y="7" width="10" height="3" fill="#f59e0b"/></svg>');
    const colors = await sampleColors(path.join(dir, "logo.svg"));
    // Rasterizing the SVG may move a channel by a unit or two.
    const near = (actual, expected) => [1, 3, 5].every((at) => Math.abs(parseInt(actual.slice(at, at + 2), 16) - parseInt(expected.slice(at, at + 2), 16)) <= 3);
    assert.ok(near(colors.accent, "#1d4ed8"), colors.accent);
    assert.ok(near(colors.accent2, "#f59e0b"), colors.accent2);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("the run's agent draws from the picked image wherever it is kept: its folder first, else fetched from Noyau", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-social-locate-"));
  try {
    const calls = [];
    const api = async (url) => { calls.push(url); if (url.includes("run-old")) throw new Error("gone"); return { name: "Logo.png", data: Buffer.from("picked").toString("base64") }; };
    const plan = { assets: { source: ".noyau/files/Logo.png", bannerSource: ".noyau/files/facebook-banner-1-1.png" } };
    const locate = sourceLocator(api, { id: "run-1" }, plan, dir);
    await fs.writeFile(path.join(dir, "local.svg"), "<svg/>");
    assert.equal(await locate("local.svg"), path.join(dir, "local.svg"));
    assert.deepEqual(calls, []);
    assert.equal(await fs.readFile(await locate(plan.assets.source), "utf8"), "picked");
    await locate(plan.assets.bannerSource);
    assert.deepEqual(calls, ["/api/agent/playbooks/run-1/images/avatar", "/api/agent/playbooks/run-1/images/banner"]);
    const old = sourceLocator(api, { id: "run-old" }, plan, dir);
    assert.equal(await old(DEFAULT_SOURCE), NOYAU_LOGO, "the default still has Noyau's logo to fall back on");
    await assert.rejects(old(plan.assets.source), /gone/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
