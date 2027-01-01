// SPDX-License-Identifier: AGPL-3.0-only
// Offline mode in the browser: real network cut (context.setOffline), edits, back online.
// Bench: e2e/offline.jsx (real client and real badge); Noyau server mocked here, notes version check included.
import { test, expect as baseExpect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

const expect = baseExpect.configure({ timeout: 15_000 });
test.use({ serviceWorkers: "block" });

const PLAN = "# Plan\n\nIntro.\n\nBêta lundi.\n\nAnnonce jeudi.\n";

function fakeServer() {
  const state = {
    cut: false, seq: 10, writes: [], vaultWrites: 0,
    notes: {
      n1: { id: "n1", title: "Plan", body: PLAN, tags: [], folder: "", notebookId: "nb-team", pinned: false, access: "write", updatedAt: 1000, updatedBy: "alex", trashedAt: null, sharing: { mode: "everyone" } },
      n2: { id: "n2", title: "Journal", body: PLAN, tags: [], folder: "", notebookId: "nb-vault", pinned: false, access: "owner", updatedAt: 1000, updatedBy: "alex", trashedAt: null, source: { kind: "obsidian" } },
    },
    todos: [{ id: "t1", text: "Préparer la bêta", status: "todo", completed: false, priority: "medium", dueDate: "2026-12-01", folderId: "root" }],
  };
  const json = (route, status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  async function handle(route) {
    if (state.cut) return route.abort("internetdisconnected");
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const data = request.postData() ? JSON.parse(request.postData()) : {};
    const path = url.pathname;
    if (method !== "GET") state.writes.push(`${method} ${path}`);
    if (path === "/api/notes/offline") return json(route, 200, { notes: Object.values(state.notes), ids: Object.keys(state.notes), notebooks: [], until: Date.now() });
    if (path === "/api/todos" && method === "GET") return json(route, 200, { todos: state.todos, folders: [], columns: [] });
    const todo = state.todos.find((item) => path === `/api/todos/${item.id}`);
    if (todo && method === "PATCH") { Object.assign(todo, data); return json(route, 200, { todo, todos: state.todos }); }
    if (path === "/api/notes" && method === "POST") {
      const id = `n${++state.seq}`;
      state.notes[id] = { id, tags: [], folder: "", pinned: false, access: "owner", trashedAt: null, ...data, updatedAt: 2000 + state.seq, updatedBy: "alex" };
      return json(route, 200, { note: state.notes[id] });
    }
    const note = state.notes[path.split("/")[3]];
    if (path.startsWith("/api/notes/") && !note) return json(route, 404, { error: "Note introuvable." });
    if (note && method === "GET") return json(route, 200, { note });
    if (note && method === "DELETE") { note.trashedAt = Date.now(); return json(route, 200, { trashed: true }); }
    if (note && method === "PATCH") {
      if (data.baseUpdatedAt !== undefined && data.baseUpdatedAt !== note.updatedAt) return json(route, 409, { error: "Cette note a été modifiée ailleurs entre-temps.", current: note });
      const { baseUpdatedAt, ...changes } = data;
      Object.assign(note, changes, { updatedAt: note.updatedAt + 1, updatedBy: "alex" });
      // Obsidian sync on the server side: a Noyau write rewrites the vault file once.
      if (note.source?.kind === "obsidian") state.vaultWrites += 1;
      return json(route, 200, { note });
    }
    return json(route, 404, { error: "Route inconnue." });
  }
  // Other account or imported Obsidian file: the note changes on the server during the outage.
  const elsewhere = (id, body, by) => Object.assign(state.notes[id], { body, updatedAt: state.notes[id].updatedAt + 50, updatedBy: by });
  return { state, handle, elsewhere };
}

async function open(page, server, { width = 1280, height = 800, theme = "", home = false } = {}) {
  await page.setViewportSize({ width, height });
  await page.route("**/api/**", server.handle);
  await page.goto(`/e2e/offline.html?run=${Math.random().toString(36).slice(2)}${theme ? `&theme=${theme}` : ""}${home ? "&home" : ""}`);
  // The bench module sets window.ready after i18n.js has loaded its language table, which can land after the load event.
  await page.waitForFunction(() => window.ready);
  await page.evaluate(() => window.ready);
}
const pill = (page) => page.locator(".nys-button");
async function cut(page, server, value) { server.state.cut = value; await page.context().setOffline(value); }

test("shared note edited live by Lea during my outage: paragraphs merged on return", async ({ page }) => {
  const server = fakeServer();
  await open(page, server);
  await expect(pill(page)).toHaveAttribute("aria-label", /Synchronisé/);

  await cut(page, server, true);
  await expect(pill(page)).toHaveClass(/nys-offline/);
  await expect(pill(page)).toContainText("Hors ligne");
  await page.evaluate((body) => window.api("/api/notes/n1", { method: "PATCH", body: JSON.stringify({ body, baseUpdatedAt: 1000 }) }), PLAN.replace("Annonce jeudi.", "Annonce vendredi."));
  await expect(pill(page)).toHaveAttribute("aria-label", /1 modification en attente/);
  server.elsewhere("n1", PLAN.replace("Intro.", "Intro relue par Léa."), "lea");

  await cut(page, server, false);
  await expect(pill(page)).toHaveAttribute("aria-label", /Synchronisé/);
  expect(server.state.notes.n1.body).toBe("# Plan\n\nIntro relue par Léa.\n\nBêta lundi.\n\nAnnonce vendredi.\n");
  expect(Object.keys(server.state.notes)).toHaveLength(2);
});

test("shared note, same passage on both sides: visible conflict, copy kept, « garder ma version »", async ({ page }) => {
  const server = fakeServer();
  await open(page, server);
  await cut(page, server, true);
  await page.evaluate((body) => window.api("/api/notes/n1", { method: "PATCH", body: JSON.stringify({ body, baseUpdatedAt: 1000 }) }), PLAN.replace("Bêta lundi.", "Bêta mercredi.").replace("Annonce jeudi.", "Annonce vendredi."));
  server.elsewhere("n1", PLAN.replace("Bêta lundi.", "Bêta mardi."), "lea");
  await cut(page, server, false);

  await expect(pill(page)).toHaveClass(/nys-conflict/);
  await expect(pill(page)).toContainText("Conflit");
  expect(server.state.notes.n1.body).toBe("# Plan\n\nIntro.\n\nBêta mardi.\n\nAnnonce vendredi.\n");
  const copy = Object.values(server.state.notes).find((note) => /version hors ligne/.test(note.title));
  expect(copy.body).toContain("Bêta mercredi.");

  await pill(page).click();
  const panel = page.getByRole("dialog", { name: "Synchronisation" });
  await expect(panel.getByText("Le même passage a été modifié ailleurs", { exact: false })).toBeVisible();
  await expect(panel.getByText("Bêta mercredi.")).toBeVisible();
  await expect(panel.getByText("Bêta mardi.")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Ouvrir la copie" })).toBeVisible();
  await panel.getByRole("button", { name: "Garder ma version" }).click();
  await expect(panel.getByText("Tout est à jour sur cet appareil.")).toBeVisible();
  expect(server.state.notes.n1.body).toBe("# Plan\n\nIntro.\n\nBêta mercredi.\n\nAnnonce vendredi.\n");
  expect(copy.trashedAt).toBeTruthy();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(pill(page)).toBeFocused();
});

test("task edited on both sides: distinct fields merged, disputed field kept in conflict", async ({ page }) => {
  const server = fakeServer();
  await open(page, server);
  await cut(page, server, true);
  await page.evaluate(() => window.api("/api/todos/t1", { method: "PATCH", body: JSON.stringify({ priority: "high", dueDate: "2026-12-03" }) }));
  Object.assign(server.state.todos[0], { text: "Préparer la bêta publique", dueDate: "2026-12-02" });
  await cut(page, server, false);

  await expect(pill(page)).toHaveClass(/nys-conflict/);
  expect(server.state.todos[0]).toMatchObject({ text: "Préparer la bêta publique", priority: "high", dueDate: "2026-12-02" });
  await pill(page).click();
  const panel = page.getByRole("dialog", { name: "Synchronisation" });
  await expect(panel.getByText("2026-12-03")).toBeVisible();
  await panel.getByRole("button", { name: "Garder celle du serveur" }).click();
  await expect(panel.getByText("Tout est à jour sur cet appareil.")).toBeVisible();
  expect(server.state.todos[0].dueDate).toBe("2026-12-02");
});

// The panel slides or fades in: a picture or an audit taken before the end shows neither its place nor its colours.
async function openPanel(page) {
  await pill(page).click();
  const panel = page.locator(".nys-panel");
  await expect(panel).toBeVisible();
  await expect.poll(() => panel.evaluate((node) => [node, ...document.querySelectorAll(".nyc-scrim")].flatMap((item) => item.getAnimations({ subtree: true })).filter((animation) => animation.playState !== "finished" && animation.effect.getTiming().iterations !== Infinity).length)).toBe(0);
  await expect(panel).toHaveCSS("opacity", "1");
  return panel;
}

for (const width of [1280]) {
  const size = { width, height: width > 500 ? 800 : 844 };
  const touchMin = width > 500 ? 28 : 36;
  async function openWithAgenda(page, server, agenda) {
    await open(page, server, size);
    await page.route("**/api/plugins/contributions", (route) => route.fulfill({ json: { plugins: [{ id: "agenda", name: "Agenda", offline: { actions: ["add_subscription"] } }] } }));
    await page.route("**/api/plugins/agenda/actions/**", (route) => { agenda.runs += 1; return agenda.isAnswerReplaced ? route.fulfill({ contentType: "text/html", body: "<title>Sign in</title>" }) : route.fulfill({ json: { result: null } }); });
    await page.evaluate(() => window.api("/api/plugins/contributions"));
    await cut(page, server, true);
    await page.evaluate(() => window.api("/api/plugins/agenda/actions/add_subscription", { method: "POST", body: JSON.stringify({ payload: { name: "Perso" } }) }));
  }

  test(`plugin action answered by a sign-in page at ${width} px: set aside, kept after a reload, sent once on retry`, async ({ page }, info) => {
    const server = fakeServer();
    const agenda = { runs: 0, isAnswerReplaced: true };
    await openWithAgenda(page, server, agenda);
    await cut(page, server, false);
    await expect(pill(page)).toHaveClass(/nys-conflict/);
    await page.reload();
    await page.waitForFunction(() => window.ready);
    await page.evaluate(() => window.ready);
    await expect(pill(page)).toHaveAttribute("aria-label", /1 modification à vérifier/);
    await page.evaluate(() => window.offline.sync());
    expect(agenda.runs).toBe(1);
    const panel = await openPanel(page);
    const card = panel.locator(".nys-card");
    await expect(card.locator("strong")).toHaveText("Agenda: Add subscription");
    await expect(card.getByRole("button")).toHaveCount(2);
    await expect(panel.getByRole("heading")).toHaveText(["À vérifier"]);
    await expect(panel).not.toContainText("Rien n'est perdu");
    expect(await auditUi(page, { scope: ".nys-panel", touchMin })).toEqual([]);
    await page.screenshot({ path: info.outputPath(`unconfirmed-${width}.png`) });
    agenda.isAnswerReplaced = false;
    await card.getByRole("button").first().click();
    await expect(card).toHaveCount(0);
    expect(agenda.runs).toBe(2);
  });

}
