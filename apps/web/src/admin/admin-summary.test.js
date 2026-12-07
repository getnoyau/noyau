// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { accountSummary, agentSummary, backupCommand, diskSummary, formatUptime, quotaSummary } from "./admin-summary.js";

test("quotas: lowest per engine, engines without a reading ignored", () => {
  const rows = quotaSummary({ codex: { windows: [{ remainingPercent: 72 }, { remainingPercent: 58 }] }, claude: { fiveHour: { remainingPercent: 64 }, sevenDay: { remainingPercent: 81 } } });
  assert.deepEqual(rows.map((row) => [row.key, row.remaining]), [["claude", 64], ["codex", 58]]);
});

test("accounts, agents, disk, duration", () => {
  assert.deepEqual(accountSummary([{ role: "admin" }, { role: "user", pending: true }, { role: "user", disabled: true }]), { total: 3, active: 1, admins: 1, pending: 1, disabled: 1 });
  assert.deepEqual(agentSummary([{ assistant: "claude", agentStatus: { state: "working" } }, { assistant: "shell" }, { assistant: "codex" }]), { total: 2, working: 1 });
  assert.equal(diskSummary({ usedKb: 80, totalKb: 100, availableKb: 20 }).level, "warn");
  assert.equal(diskSummary(null), null);
  assert.equal(formatUptime(3 * 86_400_000 + 4 * 3_600_000), "3 j 4 h");
  assert.equal(formatUptime(2 * 3_600_000 + 5 * 60_000), "2 h 05");
  assert.equal(formatUptime(12 * 60_000), "12 min");
});

test("commande de sauvegarde", () => {
  assert.equal(backupCommand("/srv/noyau/.data"), 'tar czf "noyau-sauvegarde-$(date +%F).tar.gz" -C /srv/noyau .data');
  assert.match(backupCommand("/home/a b/.data/"), /-C '\/home\/a b' \.data$/);
  assert.equal(backupCommand(""), "");
});
