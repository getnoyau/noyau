// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block", locale: "fr-FR" });
for (const width of [390, 1280]) test(`logos in tag suggestions at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  const profile = { id: "owner", name: "Test", theme: "noyau", primary: true, hasPassword: true };
  const agents = [
    { id: "noyau-agent-source", agentId: "noyau-agent-source", name: "Source", assistant: "codex", managed: true, profileId: "owner", cwd: "/test", projectId: "noyau", agentStatus: { state: "available", label: "Disponible" } },
    { id: "noyau-agent-atlas", agentId: "noyau-agent-atlas", name: "Atlas", assistant: "claude", managed: true, profileId: "owner", cwd: "/atlas", projectId: "atlas", logoUrl: "/api/logo-test", agentStatus: { state: "available", label: "Disponible" } },
  ];
  let switched = false;
  let notes = "Note actuelle";
  let activeNotes = [{ id: "note-0123456789abcdef", text: notes, createdAt: null }];
  let archivedNotes = [];
  let revision = 1;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/logo-test") return route.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="red"/></svg>' });
    let body = {};
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: agents, quotas: {}, assistants: {} };
    else if (path === "/api/projects") body = { projects: [{ id: "atlas", name: "Atlas", logoUrl: "/api/logo-test" }] };
    else if (path === "/api/agent-tools/agents") body = { agents: [{ id: "noyau-agent-atlas", sessionId: "noyau-agent-atlas", name: "Atlas", assistant: "claude", projectName: "Atlas", projectId: "atlas" }] };
    else if (path === "/api/todos") body = { todos: [] };
    else if (path.endsWith("/memory/usage")) body = { used: 32000, limit: 32000 };
    else if (path.endsWith("/memory/notes")) body = { revision, active: activeNotes, archived: archivedNotes };
    else if (path.endsWith("/memory/notes/note-0123456789abcdef")) {
      const payload = route.request().postDataJSON();
      if (payload.action === "edit") activeNotes[0].text = payload.text;
      if (payload.action === "archive") { archivedNotes = activeNotes; activeNotes = []; }
      if (payload.action === "unarchive") { activeNotes = archivedNotes; archivedNotes = []; }
      notes = activeNotes.map((item) => item.text).join("\n\n"); revision += 1;
      body = { notes, revision, text: notes };
    }
    else if (path.endsWith("/memory/history")) body = { versions: [{ id: "123-0123456789abcdef", at: "2026-01-01T10:00:00Z", size: 13, reason: "set", assistant: "codex" }] };
    else if (path.endsWith("/memory/history/123-0123456789abcdef/restore")) { notes = "Ancienne note"; body = { notes, revision: 2, text: notes }; }
    else if (path.endsWith("/memory/history/123-0123456789abcdef")) body = { id: "123-0123456789abcdef", notes: "Ancienne note" };
    else if (path.endsWith("/memory")) body = { notes, revision, text: notes };
    else if (path.endsWith("/conversation")) body = { available: true, messages: [
      { direction: "in", text: "Avant la bascule", at: "2026-01-01T10:00:00Z" },
      { direction: "out", text: "Après la bascule", at: "2026-01-01T10:02:00Z" },
    ], contextTransition: switched ? null : { kind: "switch", from: "claude", to: "codex", startedAt: "2026-01-01T10:01:00Z" }, contextEvents: switched ? [{ kind: "switch", from: "claude", to: "codex", at: "2026-01-01T10:01:30Z" }] : [] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?session=noyau-agent-source");
  await page.locator(".terminal-toolbar").waitFor();
  const more = page.getByRole("button", { name: "Actions du fil", exact: true });
  if (await more.isVisible()) { await more.click(); await page.getByRole("button", { name: /^Mémoire de l’agent/ }).click(); }
  else await page.locator(".memory-warning").click();
  const memory = page.getByRole("dialog", { name: "Mémoire commune" });
  const note = memory.locator(".ny-mem-note").first();
  await note.getByRole("button", { name: "Modifier", exact: true }).click();
  await note.getByLabel("Modifier la note").fill("Note corrigée");
  await note.getByRole("button", { name: "Enregistrer" }).click();
  await expect(note).toContainText("Note corrigée");
  await note.getByRole("button", { name: "Archiver" }).click();
  await memory.getByRole("button", { name: /^Archivées/ }).click();
  await memory.getByRole("button", { name: "Réactiver" }).click();
  await memory.getByRole("tab", { name: /^Sauvegardes/ }).click();
  await memory.locator(".ny-mem-history-list button").click();
  await expect(memory.locator(".ny-mem-compare")).toContainText("Ancienne note");
  await expect(memory.locator(".ny-mem-compare")).toContainText("Note corrigée");
  await memory.getByRole("button", { name: "Restaurer cette version" }).click();
  await memory.getByRole("tab", { name: "Éditeur brut" }).click();
  await expect(memory.locator("textarea")).toHaveValue("Ancienne note");
  await memory.getByRole("button", { name: "Fermer" }).first().click();
  const input = page.getByLabel("Message à l’agent");
  await expect(input).toBeVisible();
  await input.fill("@atl");
  const option = page.getByRole("option", { name: /Atlas/ });
  await expect(option).toBeVisible();
  await expect(option.locator(".agent-icon img")).toBeVisible();
  await option.click();
  await expect(input).toHaveValue(/@Atlas/);
  await input.fill("Premier message en attente");
  const tools = page.getByRole("button", { name: "Plus d’outils" }); if (await tools.isVisible()) await tools.click();
  await page.getByRole("button", { name: "Mettre en file d'attente" }).click();
  await input.fill("Second message en attente");
  if (await tools.isVisible()) await tools.click();
  await page.getByRole("button", { name: "Mettre en file d'attente" }).click();
  await expect(page.locator(".agent-chat-message.user").filter({ hasText: "Premier message en attente" })).toHaveCount(1);
  await expect(page.locator(".agent-chat-message.user").filter({ hasText: "Second message en attente" })).toHaveCount(1);
  await expect(page.locator(".agent-chat-queue-actions").getByRole("button", { name: "Annuler", exact: true })).toHaveCount(2);
  const feed = page.locator("[data-chat-id]");
  await expect(page.locator(".agent-chat-context-loading")).toHaveCount(1);
  const sequence = await feed.allTextContents();
  expect(sequence.findIndex((x) => x.includes("Avant la bascule"))).toBeLessThan(sequence.findIndex((x) => x.includes("Passage de")));
  expect(sequence.findIndex((x) => x.includes("Passage de"))).toBeLessThan(sequence.findIndex((x) => x.includes("Après la bascule")));
  switched = true;
  await expect(page.locator(".agent-chat-context-loading")).toHaveCount(0, { timeout: 10000 });
  // The finished switch leaves its from -> to card where the loading line was.
  await expect(page.locator(".agent-chat-feed .nysc-card")).toHaveCount(1);
  await expect(page.locator(".nysc-card .nysc-tile.is-to")).toContainText("Codex");
});
