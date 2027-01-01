// SPDX-License-Identifier: AGPL-3.0-only
// When the application "Noyau" started this server (apps/server/macos-app/launcher.swift), it is launchd's job, not Node.
export const startedByApp = ({ env = process.env, ppid = process.ppid } = {}) => (ppid > 1 && Number(env.NOYAU_APP_PID) === ppid ? ppid : 0);

// A killed application leaves its server running, and the one launchd starts next would find the port taken.
export function leaveWithApp({ env = process.env, parent = () => process.ppid, stop = () => process.kill(process.pid, "SIGTERM"), everyMs = 2000 } = {}) {
  const app = startedByApp({ env, ppid: parent() });
  if (!app) return null;
  const timer = setInterval(() => { if (parent() !== app) { clearInterval(timer); stop(); } }, everyMs);
  timer.unref();
  return timer;
}
