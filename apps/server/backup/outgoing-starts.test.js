// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";

// What still runs while outgoing actions are paused, and why it cannot act outward or wake an agent. Anything else the
// server starts goes through outgoing.start, or checks outgoing.held() first.
const RUNS_WHILE_PAUSED = {
  "setInterval(backupMemories": "local copies of agent memories",
  "shareOwnFiles(": "file rights between the two system users",
  "sshRelay.start": "local relay an agent asks through; agents are asleep",
  "engineUpdates.start": "installs engine updates",
  "engineProviders.start": "reads which providers are installed",
  "sweepSharedFiles": "local clean-up",
  "folderAccess.refresh": "reads what macOS allows on this machine",
  "storageMaintenance.start": "local clean-up",
  "sweepVaults": "local clean-up",
  "pluginUpdates.start": "reads the plugin catalogue",
  "updateChecker.start": "reads the latest version",
  "teamBudget.start": "only ever stops agents",
  "previews.forget": "forgets previews of agents that are gone",
  "projectScripts.forget": "forgets scripts of agents that are gone",
  "missionBrowsers.forget": "forgets browsers of agents that are gone",
  "screenControl.forget": "forgets screen grants of agents that are gone",
  "threads.sweep": "local thread states",
  "sendLedger.start": "notes a message being typed again; the outbox that types it is started with outgoing.start",
  "refreshLocalTls": "local certificate",
  "syncWifiDiscovery": "lets this machine be found, like Noyau Connect",
  "syncEasyName": "lets this machine be found by its local name",
  "powerService.tick": "keeps the machine awake",
  "backupService.start": "the backup itself",
  "promptWatcher.start": "notifications, muted while paused",
  "claudeQuota.start": "reads quotas",
  "claudeAccountQuotas.start": "reads quotas",
  "antigravityQuota.start": "reads quotas",
  "codexQuota.start": "reads quotas",
  "quotaNotifier.start": "notifications, muted while paused",
  "quotaStats.start": "reads quotas",
  "usageWatch.start": "notifications, muted while paused",
  "sessionReaper.start": "brings lost agents back asleep",
  "startAgentMemoryGuard(": "puts idle agents to sleep; it is told of the pause and wakes none",
  "startHostGate(": "serves a preview when a person opens one",
  "peers.schedule.start": "at once only right after a takeover the owner asked for: this machine leads its group now",
};

const STARTS = /\bsetInterval\(|\.(?:start|resume[A-Z]\w*|startAll|startSchedules|startWatchdog)\(|(?<![.\w])start[A-Z]\w*\(/g;

/** The end of the call whose parenthesis opens at `open`. */
function closing(source, open) {
  let depth = 0;
  for (let at = open; at < source.length; at += 1) {
    if (source[at] === "(") depth += 1;
    else if (source[at] === ")" && !--depth) return at;
  }
  throw new Error("unbalanced call");
}

function unguarded(source) {
  const held = [...source.matchAll(/\boutgoing\.start\(/g)].map((match) => [match.index, closing(source, match.index + match[0].length - 1)]);
  const found = [];
  for (const match of source.matchAll(STARTS)) {
    if (held.some(([from, to]) => match.index >= from && match.index <= to)) continue;
    const line = source.slice(source.lastIndexOf("\n", match.index) + 1, source.indexOf("\n", match.index));
    // Starting an agent for someone who asked is not the server acting on its own.
    if (/^\s*(\/\/|startAgent:)|threadService\.start\(/.test(line)) continue;
    const call = match[0] === "setInterval(" ? source.slice(match.index, closing(source, match.index + match[0].length - 1) + 1) : line;
    if (match[0] === "setInterval(" && call.includes("outgoing.held()")) continue;
    found.push(call);
  }
  return found;
}

test("nothing the server starts on its own escapes the pause after a restore", async () => {
  const source = await fs.readFile(new URL("../index.js", import.meta.url), "utf8");
  const known = Object.keys(RUNS_WHILE_PAUSED);
  const calls = unguarded(source);
  assert.deepEqual(calls.filter((call) => !known.some((name) => call.includes(name))), [], "start it with outgoing.start, or say here why it may run");
  assert.deepEqual(known.filter((name) => !calls.some((call) => call.includes(name))), [], "no longer started: remove it from the list");
});

test("the check sees a start that escapes the pause", () => {
  assert.deepEqual(unguarded("outgoing.start(\"a\", () => a.start());\nb.start();\n"), ["b.start();"]);
  assert.deepEqual(unguarded("startThings({ a });\noutgoing.start(\"b\", () => startOthers({ b }));\n"), ["startThings({ a });"]);
  assert.equal(unguarded("setInterval(() => { if (outgoing.held()) return; c(); }, 1);\nsetInterval(d, 1);\n").length, 1);
});
