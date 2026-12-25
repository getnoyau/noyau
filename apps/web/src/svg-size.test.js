// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { cachedProjectImage } from "./project-image-cache.js";
import { sizedImage, sizedSvg } from "./svg-size.js";

const NS = 'xmlns="http://www.w3.org/2000/svg"';

test("an SVG with only a viewBox gets a size in the same proportions", () => {
  assert.equal(sizedSvg(`<svg ${NS} viewBox="0 0 120 120"><rect width="120" height="60"/></svg>`), `<svg width="512" height="512" ${NS} viewBox="0 0 120 120"><rect width="120" height="60"/></svg>`);
  assert.match(sizedSvg(`<svg viewBox='0,0,225,45'/>`), /^<svg width="512" height="102.4" viewBox/);
});

test("a percentage or a single side is not a size", () => {
  assert.equal(sizedSvg('<svg width="100%" height="100%" stroke-width="2" viewBox="0 0 10 20"/>'), '<svg width="256" height="512" stroke-width="2" viewBox="0 0 10 20"/>');
  assert.equal(sizedSvg('<svg width="24" viewBox="0 0 24 24"/>'), '<svg width="512" height="512" viewBox="0 0 24 24"/>');
});

test("the prolog, comments and doctype before the root are kept", () => {
  const prolog = '\uFEFF<?xml version="1.0"?>\n<!-- <svg viewBox="0 0 1 9"> -->\n<!DOCTYPE svg PUBLIC "a" "b" [ <!ENTITY ns "x"> ]>\n';
  assert.equal(sizedSvg(`${prolog}<svg viewBox="0 0 8 8"></svg>`), `${prolog}<svg width="512" height="512" viewBox="0 0 8 8"></svg>`);
});

test("a sized SVG, one without a usable viewBox and other text stay as they are", () => {
  for (const text of ['<svg width="64" height="32px" viewBox="0 0 10 10"/>', "<svg/>", '<svg viewBox="0 0 0 10"/>', '<svg viewBox="none"/>', "<html><svg viewBox='0 0 1 1'/></html>", ""]) assert.equal(sizedSvg(text), text);
});

test("a hostile file is read in linear time", () => {
  const many = 5000;
  const start = performance.now();
  for (const prolog of ["<!--a-->\n".repeat(many), "<?a?>\n".repeat(many), "<!DOCTYPE a>".repeat(many), `<!DOCTYPE svg [${"]\n".repeat(many)}]>`]) {
    for (const rest of ['<svg:svg viewBox="0 0 1 1"/>', '<svg viewBox="0 0 1 1', "<!--", "<?", "<!DOCTYPE svg [ ]", ""]) assert.equal(sizedSvg(prolog + rest), prolog + rest);
    assert.equal(sizedSvg(`${prolog}<svg viewBox="0 0 1 1"/>`), `${prolog}<svg width="512" height="512" viewBox="0 0 1 1"/>`);
  }
  const digits = "1".repeat(200_000);
  assert.match(sizedSvg(`<svg width="${digits}x" height="1" viewBox="0 0 1 1"/>`), /^<svg width="512" height="512" viewBox/);
  assert.ok(performance.now() - start < 1000, "no backtracking");
});

test("only SVG blobs are read, and a project's logo comes out sized", async () => {
  const png = new Blob(["<svg viewBox='0 0 1 1'/>"], { type: "image/png" });
  assert.equal(await sizedImage(png), png);
  assert.equal(await sizedImage(null), null);
  const fetchImpl = async () => new Response('<svg viewBox="0 0 120 120"/>', { headers: { "Content-Type": "image/svg+xml; charset=utf-8" } });
  const logo = await cachedProjectImage("/api/projects/p/logo?v=1", "scope", { storage: null, fetchImpl, thumb: async () => {} });
  assert.match(logo.type, /^image\/svg\+xml/);
  assert.equal(await logo.text(), '<svg width="512" height="512" viewBox="0 0 120 120"/>');
});
