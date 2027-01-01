// SPDX-License-Identifier: AGPL-3.0-only
// A phone conversation with everything that used to add a band under the header: pins, screen control, a manager and a mission.
import { mockApi, profile, projects, sessions } from "./shell-fixtures.mjs";
import { seedStorage } from "./storage.mjs";

const HOUR_MS = 3_600_000;
const inHours = (hours) => new Date(Date.now() + hours * HOUR_MS).toISOString();
export const BUSY_ID = "noyau-claude-agents";
const PLAN = "1. Open the publisher page of the shop 2. Fill in the description of the app 3. Send it for review";

export async function openBusyThread(page, { name = "Atlas", theme = "noyau", lang = "en", screen = {} } = {}) {
  const mission = { projectId: projects[0].id, boardId: "release", title: "Release of the shop", done: 3, total: 5, blocked: 0, updatedAt: inHours(-1), current: { title: "Check the payment page on a phone" } };
  const budgets = { claude: { cap: 5, status: "ok", percent: 1.2, resetsAt: inHours(72) } };
  const autonomy = { enabled: true, paused: false, level: "normal", levelPending: false, assistant: "claude", allowedLevels: ["eco", "normal", "max"], held: null, keepAliveExhausted: false, lastError: null, mission: { kind: "review", cadenceHours: 24, nextCycleAt: inHours(23), lastCycleAt: null, cycleCount: 0, running: false, requested: false, held: null, budgetState: { status: "ok" }, budgets, watchIncidents: false, cycles: [], forecast: { status: "pending" } } };
  const pinnedMessages = ["The release goes out on Friday", "Never publish without my word"].map((preview, index) => ({ id: `pin-${index}`, preview, direction: index ? "in" : "out" }));
  const messages = Array.from({ length: 12 }, (_, index) => ({ direction: index % 2 ? "out" : "in", kind: index % 2 ? "reply" : "founder", text: index % 2 ? "The payment page is checked on two browsers. Nothing is left to do before the release, apart from the description." : "Where are we?", at: Date.now() - (12 - index) * 60_000 }));
  const server = { stops: 0, stoppedActions: 0, active: { sessionId: BUSY_ID, since: 1, name, controller: "agent", mode: "supervised", planApproved: true, unattended: null, pendingStop: null, ask: null, confirm: null, step: { atMs: Date.now(), actor: "agent", action: "click", x: 640, y: 320 }, ...screen } };
  const session = { ...sessions.find((item) => item.id === BUSY_ID), name, mission, pinnedMessages, autonomous: { mission: true, isManager: true, paused: false, cycleRunning: false } };
  await page.routeWebSocket(/\/ws\//, () => {});
  await mockApi(page, { profile: { ...profile, theme }, sessions: [session, ...sessions.filter((item) => item.id !== BUSY_ID)] });
  await page.route("**/api/**", (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (pathname === "/api/screen-control") return json({ active: server.active, plans: [], computer: { available: true, enabled: true, requests: [], off: [], unasked: [] } });
    if (pathname === `/api/sessions/${BUSY_ID}/screen/stop`) { Object.assign(server, { stops: server.stops + 1, active: null }); return json({}); }
    if (pathname === `/api/sessions/${BUSY_ID}/screen/stop-action`) { server.stoppedActions += 1; server.active = { ...server.active, pendingStop: null }; return json({ ok: true }); }
    if (pathname === `/api/sessions/${BUSY_ID}/screen`) return json({ open: true, history: [{ action: "click", actor: "agent", x: 640, y: 320 }, { action: "approve", kind: "plan", actor: "user" }, { action: "confirm", kind: "plan", actor: "agent", note: PLAN }] });
    if (pathname === `/api/sessions/${BUSY_ID}/conversation`) return json({ available: true, messages, total: messages.length, pinnedMessages, autonomy });
    if (pathname.endsWith("/tracking/release")) return json({ id: "release", title: mission.title, features: [{ id: "a", title: "Write the description", status: "done" }, { id: "b", title: mission.current.title, status: "inProgress" }] });
    return route.fallback();
  });
  await seedStorage(page, { lang: lang.includes("-") ? "" : lang, theme });
  await page.goto(`/?session=${BUSY_ID}&theme=${theme}&lang=${lang}`);
  await page.locator(".agent-chat-feed").getByText("Where are we?").first().waitFor();
  return server;
}
