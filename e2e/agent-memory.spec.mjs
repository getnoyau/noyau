// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });

const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "mobile", width: 390, height: 844 },
];

for (const vp of VIEWPORTS) {
  for (const theme of ["dark", "light"]) {
    test(`agent-memory modal ${vp.name} ${theme} passes ui-audit`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const profile = { id: "owner", name: "Test", theme: theme === "light" ? "light" : "noyau", primary: true, hasPassword: true };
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
        else if (p.endsWith("/memory/usage")) body = { used: 14831, limit: 32000 };
        else if (p.endsWith("/memory/notes")) {
          body = {
            active: [
              { id: "n1", text: "Déploiements stricts : tests sur ports isolés 5310-5399.", createdAt: "2026-11-28T10:00:00Z" },
              { id: "n2", text: "Toujours vérifier auditUi à 1280px et 390px.", createdAt: "2026-11-28T12:00:00Z" },
            ],
            archived: [{ id: "n0", text: "Ancienne contrainte archivée.", archivedAt: "2026-11-20T09:00:00Z" }],
          };
        } else if (p.endsWith("/memory/history")) {
          body = { versions: [{ id: "v1", at: "2026-11-28T11:00:00Z", size: 1200, reason: "manual", assistant: "codex" }] };
        } else if (p.endsWith("/memory/history/v1")) {
          body = { id: "v1", notes: "Version précédente des notes." };
        } else if (p.endsWith("/memory-preview")) {
          body = { moment: "launch", text: "Règles\n\nFaits", tokens: 120, aroundTokens: 0, parts: [{ title: "Rules", text: "Règles", tokens: 60 }, { title: "Project facts", text: "Faits", tokens: 60 }] };
        } else if (p.endsWith("/memory")) {
          body = { notes: "Déploiements stricts : tests sur ports isolés 5310-5399.", revision: 1, text: "# Mémoire commune\n\nContenu complet." };
        } else if (p.endsWith("/conversation")) {
          body = { available: true, messages: [{ direction: "out", text: "Prêt.", at: "2026-11-28T10:00:00Z" }] };
        }
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      });

      await page.goto("/?session=noyau-agent-source");
      await page.locator(".terminal-toolbar").waitFor();
      await page.locator('.terminal-toolbar [data-tour="thread-more"]:visible').click();
      await page.getByRole("button", { name: /^Mémoire de l’agent/ }).click();

      const modal = page.getByRole("dialog", { name: "Mémoire commune" });
      await expect(modal).toBeVisible();
      await expect(modal.locator(".ny-mem-note")).toHaveCount(2);
      expect(await auditUi(page, { scope: ".ny-mem-modal", touchMin: vp.width < 640 ? 36 : 28 })).toEqual([]);
      if (theme === "dark") {
        await modal.screenshot({ path: shotPath(`agent-memory-${vp.name}-notes.png`) });
      }

      await modal.getByRole("tab", { name: "Éditeur brut" }).click();
      await expect(modal.locator("#agent-memory-notes")).toBeVisible();
      expect(await auditUi(page, { scope: ".ny-mem-modal", touchMin: vp.width < 640 ? 36 : 28 })).toEqual([]);

      await modal.getByRole("tab", { name: /^Sauvegardes/ }).click();
      await modal.locator(".ny-mem-history-item").first().click();
      await expect(modal.locator(".ny-mem-compare")).toBeVisible();
      expect(await auditUi(page, { scope: ".ny-mem-modal", touchMin: vp.width < 640 ? 36 : 28 })).toEqual([]);
      if (theme === "dark") {
        await modal.screenshot({ path: shotPath(`agent-memory-${vp.name}-history.png`) });
      }

      await modal.locator(".ny-mem-tab").last().click();
      await expect(modal.locator(".nycp-parts details")).toHaveCount(2);
      expect(await auditUi(page, { scope: ".ny-mem-modal", touchMin: vp.width < 640 ? 36 : 28 })).toEqual([]);
    });
  }
}
