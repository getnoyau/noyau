// SPDX-License-Identifier: AGPL-3.0-only
// Heavy children (browsers, local models, video) run in a systemd scope of their own, with a memory cap: past it the kernel
// kills inside that scope only. In Noyau's cgroup, their memory counts as Noyau's and their death can stop the whole service.
// Without a systemd user session (macOS, Windows, containers) they start as plain children.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const HEAVY_SLICE = "app-noyauheavy.slice";
const TOTAL_MB = Math.round(os.totalmem() / 2 ** 20);
const MAX_SHARE = 0.75;
const HIGH_SHARE = 0.9;
const MAX_SWAP_MB = 2048;

// share: part of the machine's memory; minMb: what the job needs to work at all; oomScore: who the kernel picks first.
export const HEAVY_KINDS = {
  // Chrome moves its main process to a scope of its own (its keyring needs the session bus); its tabs stay under this cap.
  "user-browser": { share: 0.4, minMb: 2048, oomScore: 500 },
  "agent-browser": { share: 0.25, minMb: 1536, oomScore: 700 },
  "local-model": { share: 0.25, minMb: 3584, oomScore: 700 },
  ollama: { share: MAX_SHARE, minMb: 4096, oomScore: 700 },
  video: { share: 0, minMb: 1024, oomScore: 700 },
  voice: { share: 0, minMb: 2560, oomScore: 500 },
  emulator: { share: 0.4, minMb: 4096, oomScore: 700 },
};

export function heavyLimits(kind, totalMb = TOTAL_MB) {
  const { share, minMb, oomScore } = HEAVY_KINDS[kind];
  const maxMb = Math.round(Math.min(totalMb * MAX_SHARE, Math.max(minMb, totalMb * share)));
  return { maxMb, highMb: Math.round(maxMb * HIGH_SHARE), swapMb: Math.min(MAX_SWAP_MB, Math.round(maxMb / 4)), oomScore };
}

// "$@" = unit, oomScore, then the systemd properties up to "--", then the command. Each step replaces the shell (exec), so the
// pid, the pipes and the signals stay those of the command. The scope is tried on `true` first: when it is refused, the command
// still starts. OOMPolicy keeps the other tabs of a browser when one of them is killed; without --expand-environment=no,
// systemd 254+ may rewrite a "$" in the arguments (a web address). Older versions know neither and get the plain scope.
export const SCOPE_SCRIPT = `unit=$1; score=$2; shift 2
{ echo "$score" > /proc/self/oom_score_adj; } 2>/dev/null
props=
while [ "$1" != "--" ]; do props="$props -p $1"; shift; done
shift
if command -v systemd-run >/dev/null 2>&1; then
  for extra in "-p OOMPolicy=continue --expand-environment=no" ""; do
    if timeout 5 systemd-run --user --scope --quiet --collect --slice=${HEAVY_SLICE} $props $extra -- true </dev/null >/dev/null 2>&1; then
      exec systemd-run --user --scope --quiet --collect --slice=${HEAVY_SLICE} --unit="$unit" $props $extra -- "$@"
    fi
  done
fi
exec "$@"`;

let count = 0;

/** The same cap as systemd-run properties, for a child started as a transient service. */
export function heavyProperties(kind, totalMb = TOTAL_MB) {
  const { maxMb, highMb, swapMb } = heavyLimits(kind, totalMb);
  return [`MemoryHigh=${highMb}M`, `MemoryMax=${maxMb}M`, `MemorySwapMax=${swapMb}M`];
}

/** Arguments of SCOPE_SCRIPT for one start, up to and including "--". */
export function scopeArgs(kind, totalMb = TOTAL_MB) {
  const unit = `noyau-heavy-${kind}-${process.pid}-${Date.now().toString(36)}-${(count += 1)}.scope`;
  return [unit, String(HEAVY_KINDS[kind].oomScore), ...heavyProperties(kind, totalMb), "--"];
}

/** Whether heavy children get a scope here. NOYAU_HEAVY_SCOPE=off starts them as plain children. */
export const hasScopes = ({ env = process.env, platform = process.platform } = {}) => platform === "linux" && env.NOYAU_HEAVY_SCOPE !== "off";

/** [file, args] that starts the command in its own scope; unchanged when there is no scope, or no such command (spawn then says ENOENT). */
export function heavyCommand(kind, file, args = [], { env = process.env, platform = process.platform } = {}) {
  if (!hasScopes({ env: process.env, platform }) || !isOnPath(file, env)) return [file, args];
  return ["/bin/sh", ["-c", SCOPE_SCRIPT, "noyau-heavy", ...scopeArgs(kind), file, ...args]];
}

/** A spawn(file, args, options) for one kind of heavy child. */
export function heavySpawn(kind) {
  return (file, args, options = {}) => spawn(...heavyCommand(kind, file, args, { env: options.env }), options);
}

function isOnPath(file, env) {
  if (String(file).includes("/")) return existsSync(file);
  return String(env.PATH || "").split(path.delimiter).some((dir) => dir && existsSync(path.join(dir, file)));
}
