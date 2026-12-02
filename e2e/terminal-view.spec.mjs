// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// Faux agents : dans « plein-ecran », un TUI à écran alternatif et souris (comme Claude Code) ;
// ailleurs, 300 lignes de texte dans l'historique tmux.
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
  // Projet rattaché + plusieurs agents : l'en-tête téléphone affiche tous ses boutons (Changer d'agent, Fichiers…).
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
    await page.locator(".agent-chat-toggle").click({ timeout: 30_000 });
  }
  await expect(page.locator(".xterm-rows")).toContainText(/READY|PRET/, { timeout: 20_000 });
}

// Une seule ligne : tous les éléments visibles de la barre partagent la même bande verticale.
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

// Glisser vers le bas = remonter dans l'historique (CDP : vrais évènements tactiles).
async function swipe(context, page, distance) {
  const box = await page.locator(".terminal-frame").boundingBox();
  const cdp = await context.newCDPSession(page);
  const x = box.x + box.width / 2;
  const startY = distance > 0 ? box.y + 60 : box.y + box.height - 60;
  const touch = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  await touch("touchStart", startY);
  for (let step = 1; step <= 12; step++) { await touch("touchMove", startY + (distance * step) / 12); await page.waitForTimeout(20); }
  await touch("touchEnd");
}
async function wheel(page, deltaY, times = 4) {
  const box = await page.locator(".terminal-frame").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let step = 0; step < times; step++) { await page.mouse.wheel(0, deltaY); await page.waitForTimeout(60); }
}

for (const viewport of [{ width: 375, height: 812, phone: true }, { width: 390, height: 844, phone: true }, { width: 1280, height: 800, phone: false }]) {
  test(`terminal ${viewport.width}px : en-tête sur une ligne, défilement d'un agent plein écran et du texte`, async ({ browser }) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.phone, hasTouch: viewport.phone, locale: "fr-FR" });
    await noyau.login(context);
    const page = await context.newPage();
    const scrollUp = () => viewport.phone ? swipe(context, page, 300) : wheel(page, -200);
    try {
      // Agent plein écran avec souris (Claude Code) : la molette ou le doigt doivent lui parvenir.
      await openTerminal(page, ids.fullscreen, viewport.phone);
      await page.waitForTimeout(600);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/terminal-${viewport.width}.png` });
      const layout = await headerLayout(page);
      expect(layout.span, `barre du haut sur une seule ligne : ${layout.items}`).toBeLessThan(52);
      expect(layout.right).toBeLessThanOrEqual(layout.width + 1);
      expect(layout.pageOverflow).toBeLessThanOrEqual(0);
      expect(await agentPosition(page)).toBe(0);
      await scrollUp();
      await expect.poll(() => agentPosition(page), { timeout: 10_000, message: "l'agent plein écran doit défiler" }).toBeGreaterThan(0);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/terminal-${viewport.width}-defile.png` });
      await page.getByRole("button", { name: "Revenir en bas" }).click();
      await expect.poll(() => agentPosition(page), { timeout: 10_000 }).toBe(0);
      await expect(page.getByRole("button", { name: "Revenir en bas" })).toHaveCount(0);

      // Sortie texte : l'historique tmux (copy-mode) défile, puis on revient en bas.
      await openTerminal(page, ids.text, viewport.phone);
      await page.waitForTimeout(600);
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
