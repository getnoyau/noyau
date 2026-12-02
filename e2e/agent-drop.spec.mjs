// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });

test("drag & drop de fichier sur toute la conversation affiche la zone de dépôt et joint le fichier", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const profile = { id: "owner", name: "Test", theme: "noyau", primary: true, hasPassword: true };
  const agents = [
    { id: "noyau-agent-source", agentId: "noyau-agent-source", name: "Noyau", assistant: "codex", managed: true, profileId: "owner", cwd: "/test", projectId: "noyau", agentStatus: { state: "available", label: "Disponible" } },
  ];
  await page.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname;
    let body = {};
    if (p === "/api/auth/session") body = { authenticated: true, profile };
    else if (p === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (p === "/api/sessions") body = { sessions: agents, quotas: {}, assistants: {} };
    else if (p === "/api/projects") body = { projects: [{ id: "noyau", name: "Noyau" }] };
    else if (p === "/api/todos") body = { todos: [] };
    else if (p === "/api/uploads/file") body = { path: "/tmp/note.txt", name: "note.txt" };
    else if (p.endsWith("/conversation")) body = { available: true, messages: [{ direction: "out", text: "Prêt.", at: "2026-11-28T10:00:00Z" }] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });

  await page.goto("/?session=noyau-agent-source");
  await page.locator(".agent-conversation").waitFor();

  const dataTransfer = await page.evaluateHandle(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["hello"], "note.txt", { type: "text/plain" }));
    return dt;
  });

  await page.locator(".agent-chat-feed").dispatchEvent("dragenter", { dataTransfer });
  await expect(page.locator(".agent-chat-dropzone")).toBeVisible();
  await expect(page.locator(".agent-chat-dropzone")).toContainText("Dépose tes fichiers ici");
  expect(await auditUi(page, { scope: ".agent-chat-dropzone" })).toEqual([]);

  await page.locator(".agent-chat-feed").dispatchEvent("drop", { dataTransfer });
  await expect(page.locator(".agent-chat-dropzone")).toHaveCount(0);
  await expect(page.locator(".agent-chat-attachments")).toContainText("note.txt");
});
