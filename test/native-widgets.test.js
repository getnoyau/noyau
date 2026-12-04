// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { buildWidgetSnapshot, widgetAgentState, widgetAgentTask, widgetQuotas, widgetSnapshotKey, widgetTasks, widgetText, widgetToolKind } from "../apps/web/src/widget-snapshot.js";
import { paneCurrentTool, statusDetails } from "../apps/server/agent-status.js";
import { parseWidgetUrl } from "../apps/web/src/widget-links.js";

const now = Date.parse("2026-12-03T10:00:00Z");
const minutesAgo = (minutes) => new Date(now - minutes * 60000).toISOString();

test("agent states: waiting and blocked first, done only for a recent finish", () => {
  assert.equal(widgetAgentState({ agentStatus: { state: "waiting" } }, now), "waiting");
  assert.equal(widgetAgentState({ agentStatus: { state: "available", blocked: true } }, now), "waiting");
  assert.equal(widgetAgentState({ agentStatus: { state: "working" } }, now), "working");
  assert.equal(widgetAgentState({ agentStatus: { state: "available", subagents: 2 } }, now), "working");
  assert.equal(widgetAgentState({ agentStatus: { state: "limited" } }, now), "limited");
  assert.equal(widgetAgentState({ agentStatus: { state: "available" }, activityAt: minutesAgo(5) }, now), "done");
  assert.equal(widgetAgentState({ agentStatus: { state: "available" }, activityAt: minutesAgo(90) }, now), "idle");
});

test("quotas come from the quotas object, lowest window per engine", () => {
  const rows = widgetQuotas({ claude: { fiveHour: { remainingPercent: 64 }, sevenDay: { remainingPercent: 80 } }, codex: { windows: [{ remainingPercent: 72 }, { remainingPercent: 90 }] }, antigravity: { windows: [] } });
  assert.deepEqual(rows.map(({ name, percent }) => [name, percent]), [["Claude", 64], ["Codex", 72]]);
  assert.deepEqual(widgetQuotas([]), []);
  assert.deepEqual(widgetQuotas(null), []);
});

test("tasks: open only, dated first, then priority; links and tokens stripped", () => {
  const tasks = widgetTasks([
    { id: "1", text: "Low", priority: "low", status: "todo" },
    { id: "2", text: "Done", status: "done", priority: "high" },
    { id: "3", text: "High https://example.com/secret?token=abc", priority: "high", status: "review" },
    { id: "4", text: "Due tomorrow", dueDate: "2026-12-04", status: "todo" },
    { id: "5", text: "Late", dueDate: "2026-12-01", status: "todo" },
    { id: "6", text: "Medium", priority: "medium", status: "todo" },
  ], now);
  assert.deepEqual(tasks.map((task) => task.id), ["5", "4", "3", "6"]);
  assert.equal(tasks[0].overdue, true);
  assert.equal(tasks[1].overdue, false);
  assert.equal(tasks[2].title, "High");
  assert.equal(tasks[2].review, true);
  assert.equal(widgetText(`key ${"a".repeat(40)} end`), "key … end");
  assert.ok(widgetText("x".repeat(30) + " " + "y ".repeat(60)).length <= 80);
});

test("snapshot: counts, ranked agents, project names and no server data beyond names", () => {
  const sessions = [
    { id: "s1", name: "Idle", assistant: "codex", agentStatus: { state: "available" }, activityAt: minutesAgo(120), token: "secret", cwd: "/home/x" },
    { id: "s2", name: "Busy", assistant: "claude", projectId: "p1", agentStatus: { state: "working" } },
    { id: "s3", name: "Asks", assistant: "claude", agentStatus: { state: "waiting" } },
    { id: "s4", name: "Archived", archived: true, agentStatus: { state: "working" } },
  ];
  const snapshot = buildWidgetSnapshot({ sessions, quotas: { claude: { fiveHour: { remainingPercent: 40 } } }, projects: [{ id: "p1", name: "Site" }], todos: [], labels: { headline: "1 actif" }, now });
  assert.deepEqual(snapshot.counts, { working: 1, waiting: 1, done: 0, limited: 0, total: 3 });
  assert.deepEqual(snapshot.agents.map((agent) => agent.id), ["s3", "s2", "s1"]);
  assert.equal(snapshot.agents[1].project, "Site");
  assert.equal(snapshot.agents[0].engine, "Claude");
  assert.equal(snapshot.topQuota, 40);
  assert.equal(snapshot.labels.headline, "1 actif");
  const json = JSON.stringify(snapshot);
  assert.doesNotMatch(json, /secret|\/home\/x/);
  assert.equal(widgetSnapshotKey({ ...snapshot, updatedAt: 1 }), widgetSnapshotKey({ ...snapshot, updatedAt: 2 }));
});

test("active agents carry their task, tool and start time for the lock screen", () => {
  const todos = [
    { id: "t1", text: "Old task", sessionId: "s2", activityAt: minutesAgo(60) },
    { id: "t2", text: "Fix the **checkout** https://x.test/secret", sessionId: "s2", activityAt: minutesAgo(5) },
    { id: "t3", text: "Done task", sessionId: "s2", completed: true, activityAt: minutesAgo(1) },
  ];
  assert.equal(widgetAgentTask(todos, "s2"), "Fix the checkout");
  assert.equal(widgetAgentTask(todos, "nobody"), "");
  assert.equal(widgetToolKind({ state: "working", tool: "Edit" }), "edit");
  assert.equal(widgetToolKind({ state: "working", compacting: true }), "compact");
  assert.equal(widgetToolKind({ state: "working", tool: "mystery" }), null);
  const sessions = [
    { id: "s2", name: "Busy", assistant: "claude", agentStatus: { state: "working", tool: "Bash", since: minutesAgo(12) } },
    { id: "s3", name: "Asks", assistant: "codex", project: { name: "App" }, agentStatus: { state: "waiting" } },
    { id: "s4", name: "Free", assistant: "codex", agentStatus: { state: "available" }, activityAt: minutesAgo(200) },
  ];
  const snapshot = buildWidgetSnapshot({ sessions, todos, toolLabels: { command: "Lance une commande" }, since: () => now - 30000, lang: "fr", now });
  const [asks, busy, free] = snapshot.agents;
  assert.equal(busy.task, "Fix the checkout");
  assert.equal(busy.tool, "Lance une commande");
  assert.equal(busy.since, now - 12 * 60000);
  assert.equal(asks.since, now - 30000);
  assert.equal(asks.project, "App");
  assert.equal(free.since, null);
  assert.equal(free.task, "");
  assert.equal(snapshot.lang, "fr");
});

test("the server reports a tool name only, never its arguments, and when the state began", () => {
  const pane = "⏺ Read(src/app.js)\n  ⎿ Read 20 lines\n⏺ Bash(curl -H 'Authorization: Bearer abc' https://x)\n  ⎿ Running…\n✻ Working… (12s · esc to interrupt)";
  assert.equal(paneCurrentTool(pane), "Bash");
  assert.equal(paneCurrentTool("nothing here"), null);
  const at = "2026-12-03T09:48:00.000Z";
  const details = statusDetails({ state: "working", label: "Travail" }, { agentState: "working", agentStateUpdatedAt: at }, pane);
  assert.deepEqual(details, { state: "working", label: "Travail", since: at, tool: "Bash" });
  assert.equal(JSON.stringify(details).includes("Bearer"), false);
  assert.deepEqual(statusDetails({ state: "waiting" }, { agentState: "working", agentStateUpdatedAt: at }, pane), { state: "waiting" });
  assert.deepEqual(statusDetails({ state: "available" }, {}, pane), { state: "available" });
});

test("widget links route to agents, tasks and actions and reject anything else", () => {
  assert.deepEqual(parseWidgetUrl("noyau://agent/abc-123"), { action: "agent", session: "abc-123" });
  assert.deepEqual(parseWidgetUrl("noyau://todo/t1"), { action: "todo", todo: "t1" });
  assert.deepEqual(parseWidgetUrl("noyau://todos"), { action: "todos" });
  assert.deepEqual(parseWidgetUrl("noyau://new"), { action: "new-agent" });
  assert.deepEqual(parseWidgetUrl("noyau://dictate"), { action: "dictate", session: "" });
  assert.deepEqual(parseWidgetUrl("noyau://message?session=s1"), { action: "message", session: "s1" });
  assert.deepEqual(parseWidgetUrl("noyau://quotas"), { action: "quotas" });
  assert.deepEqual(parseWidgetUrl("noyau://home"), { action: "home" });
  assert.equal(parseWidgetUrl("noyau://agent/%3Cscript%3E"), null);
  assert.equal(parseWidgetUrl("https://evil.example/agent/x"), null);
  assert.equal(parseWidgetUrl("noyau://unknown"), null);
  assert.equal(parseWidgetUrl(""), null);
});

test("the Android widget is declared, registered and resizable", async () => {
  const manifest = await fs.readFile("apps/mobile/android/app/src/main/AndroidManifest.xml", "utf8");
  assert.match(manifest, /android:name="\.NoyauWidgetProvider"[\s\S]*?android:exported="false"[\s\S]*?android\.appwidget\.action\.APPWIDGET_UPDATE[\s\S]*?@xml\/noyau_widget_info/);
  const info = await fs.readFile("apps/mobile/android/app/src/main/res/xml/noyau_widget_info.xml", "utf8");
  assert.match(info, /android:resizeMode="horizontal\|vertical"/);
  const main = await fs.readFile("apps/mobile/android/app/src/main/java/com/getnoyau/app/MainActivity.java", "utf8");
  assert.match(main, /registerPlugin\(NoyauLiveWidgetPlugin\.class\)/);
  const plugin = await fs.readFile("apps/mobile/android/app/src/main/java/com/getnoyau/app/NoyauLiveWidgetPlugin.java", "utf8");
  assert.match(plugin, /@CapacitorPlugin\(name = "NoyauLiveWidget"\)/);
  for (const lang of ["values", "values-fr", "values-de", "values-es"]) assert.match(await fs.readFile(`apps/mobile/android/app/src/main/res/${lang}/widget_strings.xml`, "utf8"), /name="widget_empty"/);
  for (const layout of ["widget_small", "widget_medium", "widget_large"]) await fs.access(`apps/mobile/android/app/src/main/res/layout/${layout}.xml`);
});
