// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { buildWidgetSnapshot, widgetAgentState, widgetQuotas, widgetSnapshotKey, widgetTasks, widgetText } from "../src/widget-snapshot.js";
import { parseWidgetUrl } from "../src/widget-links.js";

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
  const manifest = await fs.readFile("android/app/src/main/AndroidManifest.xml", "utf8");
  assert.match(manifest, /android:name="\.NoyauWidgetProvider"[\s\S]*?android:exported="false"[\s\S]*?android\.appwidget\.action\.APPWIDGET_UPDATE[\s\S]*?@xml\/noyau_widget_info/);
  const info = await fs.readFile("android/app/src/main/res/xml/noyau_widget_info.xml", "utf8");
  assert.match(info, /android:resizeMode="horizontal\|vertical"/);
  const main = await fs.readFile("android/app/src/main/java/com/getnoyau/app/MainActivity.java", "utf8");
  assert.match(main, /registerPlugin\(NoyauLiveWidgetPlugin\.class\)/);
  const plugin = await fs.readFile("android/app/src/main/java/com/getnoyau/app/NoyauLiveWidgetPlugin.java", "utf8");
  assert.match(plugin, /@CapacitorPlugin\(name = "NoyauLiveWidget"\)/);
  for (const lang of ["values", "values-fr", "values-de", "values-es"]) assert.match(await fs.readFile(`android/app/src/main/res/${lang}/widget_strings.xml`, "utf8"), /name="widget_empty"/);
  for (const layout of ["widget_small", "widget_medium", "widget_large"]) await fs.access(`android/app/src/main/res/layout/${layout}.xml`);
});
