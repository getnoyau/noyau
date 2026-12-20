// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { AgentMapService } from "./agent-map.js";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const UNITS = `Id=shop-report.timer
Description=Nightly report
ActiveState=active
Triggers=shop-report.service
NextElapseUSecRealtime=@1797807600
TimersCalendar={ OnCalendar=*-*-* 23:00:00 ; next_elapse=@1797807600 }

Id=shop-report.service
Description=Send the shop report
ActiveState=failed
Result=exit-code
WorkingDirectory=/work/shop
ExecStart={ path=/usr/bin/node ; argv[]=/usr/bin/node report.mjs ; }

Id=shop-web.service
Description=Shop
ActiveState=active
WorkingDirectory=/work/shop
`;

function setup() {
  const calls = [];
  const service = new AgentMapService({
    store: { all: () => ({ a: { projectId: "shop", cwd: "/work/shop" }, b: { projectId: "blog", cwd: "/work/blog" } }) },
    projects: { get: (id) => ({ id }) }, tmux: { list: async () => [] }, workspaceRoot: "/work", now: () => NOW,
    moduleService: { store: { all: () => ({}) } },
    run: async (file, args) => {
      calls.push(args.join(" "));
      if (file.endsWith("crontab")) return { stdout: "30 6 * * 1 node /work/blog/digest.mjs --token=abcd1234efgh\n" }; // gitleaks:allow
      if (args.includes("list-units")) return { stdout: "shop-report.timer x\nshop-report.service x\nshop-web.service x\n" };
      return { stdout: args.includes("--user") ? UNITS : "" };
    },
  });
  return { service, calls };
}

test("automations: each project gets its timers and cron jobs, services are left out", async () => {
  const { service, calls } = setup();
  const list = await service.automations({ visibleProjects: { shop: {}, blog: {} } });
  assert.deepEqual(list.map((item) => [item.projectId, item.kind, item.status]), [["blog", "cron", "unknown"], ["shop", "timer", "err"]]);
  const [cron, timer] = list;
  assert.match(cron.name, /digest\.mjs/);
  assert.equal(cron.scheduleText, "on Monday at 06:30");
  assert.equal(JSON.stringify(list).includes("abcd1234efgh"), false);
  assert.equal(timer.name, "shop-report");
  assert.equal(timer.what, "Send the shop report");
  assert.match(timer.scheduleText, /23:00/);
  assert.equal(calls.filter((call) => call.includes("list-units")).length, 1, "the machine is read once for all projects");
});

test("automations: a project the account cannot see is never listed", async () => {
  const { service } = setup();
  assert.deepEqual((await service.automations({ visibleProjects: { blog: {} } })).map((item) => item.projectId), ["blog"]);
  assert.deepEqual(await service.automations({ visibleProjects: {} }), []);
});
