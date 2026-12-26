// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { CDP_ONLY } from "./helpers/touch.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// Let the header and terminal finish laying out before measuring them.
const HEADER_SETTLE_MS = 600;

// Allow terminal output to reach the history before checking it.
const TERMINAL_OUTPUT_WAIT_MS = 600;
// Space touch moves to simulate a finger gesture.
const TOUCH_MOVE_INTERVAL_MS = 20;
// Space wheel events to simulate repeated scrolling.
const WHEEL_INTERVAL_MS = 60;

// Fake agents: in "plein-ecran", a TUI with alternate screen and mouse (like Claude Code);
// elsewhere, 300 lines of text in the tmux history.
const CLAUDE = '#!/bin/sh\ncase "$PWD" in *plein-ecran*) exec node "$(dirname "$0")/fullscreen.mjs";; esac\ni=1\nwhile [ $i -le 300 ]; do printf "LIGNE %03d historique du terminal\\n" $i; i=$((i+1)); done\nprintf "READY\\n"\nexec cat\n';
const SHOTS = process.env.NOYAU_SHOTS_DIR;

let noyau;
const ids = {};
test.describe.configure({ mode: "serial", timeout: 120_000 });
test.beforeAll(async ({ browser }) => {
  noyau = await startIsolatedNoyau({ claudeScript: CLAUDE, files: { "fullscreen.mjs": await fs.readFile(new URL("./fake-fullscreen-agent.mjs", import.meta.url), "utf8") } });
  const fullscreenDir = path.join(noyau.directory, "plein-ecran");
  await fs.mkdir(fullscreenDir);
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(context);
  // Attached project + several agents: the phone header shows all its buttons (Changer d'agent, Fichiers...).
  const { project } = await noyau.api(context, "POST", "/api/projects", { name: "Projet de test au nom assez long pour tronquer", rootPath: noyau.directory });
  ids.fullscreen = await noyau.createSession(context, "Agent plein écran au nom vraiment très long qui doit se tronquer", project.id, fullscreenDir);
  ids.text = await noyau.createSession(context, "Agent texte", project.id);
  await context.close();
  const pane = (id) => noyau.tmux("capture-pane", "-p", "-t", id).catch(() => "");
  await expect.poll(async () => (await pane(ids.text)).includes("READY"), { timeout: 20_000 }).toBe(true);
  await expect.poll(async () => (await pane(ids.fullscreen)).includes("PRET"), { timeout: 20_000 }).toBe(true);
});
test.afterAll(async () => { await noyau?.stop(); });

const historyPosition = async (id) => Number((await noyau.tmux("display-message", "-p", "-t", id, "#{scroll_position}")).trim() || 0);
const agentPosition = async (page) => Number((await page.locator(".xterm-rows").innerText()).match(/POSITION (\d+)/)?.[1] ?? -1);

async function openTerminal(page, id, phone) {
  await page.goto(`${noyau.url}/?session=${id}`);
  if (phone) {
    await expect(async () => {
      // The phone header and the « Raccourcis » group of the thread menu both offer the toggle.
      const header = page.locator(".terminal-toolbar").getByRole("button", { name: "Afficher le terminal" });
      if (await header.isVisible()) { await header.tap({ timeout: 2000 }); return; }
      await page.getByRole("button", { name: "Actions du fil" }).tap();
      await page.getByRole("group", { name: "Raccourcis" }).getByRole("button", { name: "Afficher le terminal" }).tap({ timeout: 2000 });
    }).toPass({ timeout: 30_000 });
  } else {
    await expect(async () => {
      // The header toggle stays at the same spot in both views; "•••" offers it too.
      const header = page.locator(".agent-chat-toggle");
      if (await header.isVisible()) { await header.click({ timeout: 2000 }); return; }
      const shortcuts = page.getByRole("group", { name: "Raccourcis" });
      if (!(await shortcuts.isVisible())) await page.locator(".ny-tmenu-trigger").click({ timeout: 2000 });
      await shortcuts.getByRole("button", { name: "Afficher le terminal" }).click({ timeout: 2000 });
    }).toPass({ timeout: 30_000 });
  }
  await expect(page.locator(".xterm-rows")).toContainText(/READY|PRET/, { timeout: 20_000 });
}

// A single line: all visible bar elements share the same vertical band.
async function headerLayout(page) {
  return page.evaluate(() => {
    const bar = document.querySelector(".terminal-toolbar");
    const boxes = [...bar.querySelectorAll(":scope > *, :scope > .terminal-actions > *")]
      .filter((node) => node.offsetParent !== null && !node.classList.contains("terminal-actions"))
      .map((node) => Object.assign(node.getBoundingClientRect().toJSON(), { name: node.className || node.tagName })).filter((box) => box.width > 0 && box.height > 0);
    const top = Math.min(...boxes.map((box) => box.top));
    const bottom = Math.max(...boxes.map((box) => box.bottom));
    return { items: boxes.map((box) => `${box.name}@${Math.round(box.left)},${Math.round(box.top)} ${Math.round(box.width)}x${Math.round(box.height)}`).join(" | "), span: bottom - top, right: Math.max(...boxes.map((box) => box.right)), width: innerWidth, pageOverflow: document.scrollingElement.scrollWidth - innerWidth };
  });
}

// Swipe down = scroll back through the history (CDP: real touch events).
async function swipe(context, page, distance) {
  const box = await page.locator(".terminal-frame").boundingBox();
  const cdp = await context.newCDPSession(page);
  const x = box.x + box.width / 2;
  const startY = distance > 0 ? box.y + 60 : box.y + box.height - 60;
  const touch = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  await touch("touchStart", startY);
  for (let step = 1; step <= 12; step++) {
    await touch("touchMove", startY + (distance * step) / 12);
    await page.waitForTimeout(TOUCH_MOVE_INTERVAL_MS);
  }
  await touch("touchEnd");
}
async function wheel(page, deltaY, times = 4) {
  const box = await page.locator(".terminal-frame").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let step = 0; step < times; step++) {
    await page.mouse.wheel(0, deltaY);
    await page.waitForTimeout(WHEEL_INTERVAL_MS);
  }
}

for (const viewport of [{ width: 375, height: 812, phone: true }, { width: 390, height: 844, phone: true }, { width: 1280, height: 800, phone: false }, { width: 2560, height: 1440, phone: false }]) {
  test(`terminal ${viewport.width}px: single-line header, scrolling of a fullscreen agent and of text`, async ({ browser, browserName }) => {
    test.skip(viewport.phone && browserName !== "chromium", CDP_ONLY);
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.phone, hasTouch: viewport.phone, locale: "fr-FR" });
    await noyau.login(context);
    const page = await context.newPage();
    const scrollUp = () => viewport.phone ? swipe(context, page, 300) : wheel(page, -200);
    try {
      // Fullscreen agent with mouse (Claude Code): the wheel or finger must reach it.
      await openTerminal(page, ids.fullscreen, viewport.phone);
      await page.waitForTimeout(HEADER_SETTLE_MS);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/terminal-${viewport.width}.png` });
      const layout = await headerLayout(page);
      expect(layout.span, `top bar on a single line: ${layout.items}`).toBeLessThan(52);
      expect(layout.right).toBeLessThanOrEqual(layout.width + 1);
      expect(layout.pageOverflow).toBeLessThanOrEqual(0);
      expect(await auditUi(page, { scope: ".terminal-toolbar", touchMin: viewport.phone ? 40 : 24 }), "top bar audit").toEqual([]);
      expect(await agentPosition(page)).toBe(0);
      await scrollUp();
      await expect.poll(() => agentPosition(page), { timeout: 10_000, message: "l'agent plein écran doit défiler" }).toBeGreaterThan(0);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/terminal-${viewport.width}-defile.png` });
      await page.getByRole("button", { name: "Revenir en bas" }).click();
      await expect.poll(() => agentPosition(page), { timeout: 10_000 }).toBe(0);
      await expect(page.getByRole("button", { name: "Revenir en bas" })).toHaveCount(0);

      // Text output: the tmux history (copy-mode) scrolls, then we return to the bottom.
      await openTerminal(page, ids.text, viewport.phone);
      await page.waitForTimeout(TERMINAL_OUTPUT_WAIT_MS);
      expect(await historyPosition(ids.text)).toBe(0);
      const before = await page.locator(".xterm-rows").innerText();
      await scrollUp();
      await expect.poll(() => historyPosition(ids.text), { timeout: 10_000, message: "l'historique doit défiler" }).toBeGreaterThan(0);
      await expect.poll(() => page.locator(".xterm-rows").innerText(), { timeout: 10_000 }).not.toBe(before);
      if (viewport.phone) await page.getByRole("button", { name: "Revenir en bas" }).tap();
      else await wheel(page, 400, 20);
      await expect.poll(() => historyPosition(ids.text), { timeout: 10_000 }).toBe(0);
      await expect(page.getByRole("button", { name: "Revenir en bas" })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
}

// Where the grid sits in its frame, and whether an element still reserves a native scrollbar next to it.
const terminalFit = (page) => page.evaluate(() => {
  const box = (selector) => document.querySelector(selector).getBoundingClientRect();
  const frame = box(".terminal-frame");
  const screen = box(".terminal-frame .xterm-screen");
  const row = box(".terminal-frame .xterm-rows > div");
  const nativeBars = [...document.querySelectorAll(".terminal-frame, .terminal-frame *")]
    .filter((node) => node.clientWidth > 0 && ["scroll", "auto"].includes(getComputedStyle(node).overflowY)).map((node) => node.className);
  const color = (selector) => getComputedStyle(document.querySelector(selector)).backgroundColor;
  const sameBackground = color(".terminal-frame") === color(".terminal-frame .xterm-scrollable-element");
  return { sameBackground, left: screen.left - frame.left, right: frame.right - screen.right, bottom: frame.bottom - screen.bottom, rowHeight: row.height, nativeBars };
});
// Padding, the width the fit addon keeps for the scrollbar, and at most one column left over.
const MAX_RIGHT_GAP_PX = 8 + 14 + 9;
const MAX_PADDING_PX = 12;
async function expectFitted(page, label) {
  await expect(async () => {
    const fit = await terminalFit(page);
    expect(fit.left, `${label}: left`).toBeGreaterThanOrEqual(0);
    expect(fit.right, `${label}: right`).toBeGreaterThanOrEqual(0);
    expect(fit.right, `${label}: right`).toBeLessThanOrEqual(MAX_RIGHT_GAP_PX);
    expect(fit.bottom, `${label}: last line not cut`).toBeGreaterThanOrEqual(0);
    expect(fit.bottom, `${label}: bottom`).toBeLessThanOrEqual(MAX_PADDING_PX + fit.rowHeight);
    expect(fit.sameBackground, `${label}: no strip of another color beside the grid`).toBe(true);
    expect(fit.nativeBars, `${label}: no empty native scrollbar`).toEqual([]);
  }).toPass({ timeout: 10_000 });
}
const paneSize = async (id) => (await noyau.tmux("display-message", "-p", "-t", id, "#{pane_width}x#{pane_height}")).trim();
// tmux keeps one row for its status bar. The page fits first and tmux follows: until then it still has the size of the conversation view.
const expectTmuxHasGrid = (page, id, label) => expect.poll(async () => {
  const shown = await page.locator(".terminal-frame .xterm-rows > div").count();
  return Number((await paneSize(id)).split("x")[1]) - (shown - 1);
}, { timeout: 10_000, message: `${label}: tmux has the rows on screen` }).toBe(0);

for (const { phone, size, resized } of [
  { phone: false, size: { width: 1280, height: 800 }, resized: { width: 1000, height: 620 } },
  { phone: true, size: { width: 390, height: 844 }, resized: { width: 390, height: 520 } },
]) {
  test(`terminal ${size.width}px: the grid fills its frame, follows a resize, copies and pastes`, async ({ browser, browserName }) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: size, ...(phone && browserName !== "firefox" ? { isMobile: true } : {}), hasTouch: phone, locale: "fr-FR" });
    if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await noyau.login(context);
    const page = await context.newPage();
    try {
      await openTerminal(page, ids.text, phone);
      await expectFitted(page, "opened");
      expect(await auditUi(page, { scope: ".terminal-page", touchMin: phone ? 36 : 24 }), "terminal pane audit").toEqual([]);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/terminal-fit-${size.width}.png` });

      await expectTmuxHasGrid(page, ids.text, "opened");
      const before = await paneSize(ids.text);
      await page.setViewportSize(resized);
      await expect.poll(() => paneSize(ids.text), { timeout: 10_000, message: "tmux follows the new size" }).not.toBe(before);
      await expectFitted(page, "resized");
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/terminal-fit-${size.width}-resized.png` });
      await page.setViewportSize(size);
      await expect.poll(() => paneSize(ids.text), { timeout: 10_000, message: "tmux returns to the first size" }).toBe(before);
      await expectFitted(page, "restored");
      await expectTmuxHasGrid(page, ids.text, "restored");

      // Reading the clipboard back needs a permission only Chromium grants to tests.
      if (phone || browserName !== "chromium") return;
      const row = page.locator(".xterm-rows > div").first();
      // The size comes back before the redraw: select only once the display shows what tmux holds.
      const label = (await noyau.tmux("capture-pane", "-p", "-t", ids.text)).match(/LIGNE \d{3}/)[0];
      await expect(row).toContainText(label);
      const line = await row.boundingBox();
      const charWidth = await row.locator("span").first().evaluate((span) => span.getBoundingClientRect().width / span.textContent.length);
      const y = line.y + line.height / 2;
      await page.mouse.move(line.x + 1, y);
      await page.mouse.down();
      await page.mouse.move(line.x + charWidth * label.length, y, { steps: 5 });
      await page.mouse.up();
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/terminal-selection-${size.width}.png` });
      await page.keyboard.press("Control+c");
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(label);

      await page.evaluate(() => navigator.clipboard.writeText("PastedMarker"));
      await page.locator(".xterm-helper-textarea").focus();
      await page.keyboard.press("Control+Shift+V"); // plain Ctrl+V goes to the agent as a key
      await expect.poll(() => noyau.tmux("capture-pane", "-p", "-t", ids.text), { timeout: 10_000 }).toContain("PastedMarker");
    } finally {
      await context.close();
    }
  });
}
