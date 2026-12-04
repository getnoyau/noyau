// SPDX-License-Identifier: AGPL-3.0-only
import os from "node:os";
import { stripUrlCredentials, usablePath } from "../../packages/shared/remote-access.js";

// What the "Work on it" dialog needs. Folder, SSH login and tmux socket only reach callers with shell access
// to this machine; everyone else who can see the session or project gets the clone URL (credentials stripped).
export async function describeRemoteAccess({ kind, name, cwd, tmuxSession = null, shell = false, canShip = false, repoState, machine = machineInfo() }) {
  const folder = usablePath(cwd);
  const state = folder ? await repoState(folder).catch(() => ({ repo: false })) : { repo: false };
  const git = state.repo ? {
    remote: stripUrlCredentials(state.remote),
    branch: state.branch && state.branch !== "HEAD" ? state.branch : null,
    base: state.base || null,
    onBase: Boolean(state.onBase),
    dirty: Number(state.dirty) || 0,
    ahead: Number(state.ahead) || 0,
    pushed: Boolean(state.upstream) && !state.ahead,
  } : null;
  return {
    kind,
    name: String(name || ""),
    git,
    canShip: Boolean(canShip && git),
    shell: shell && folder ? {
      path: folder,
      user: machine.user,
      host: machine.host,
      target: machine.target,
      tmux: tmuxSession ? { session: tmuxSession, tmpdir: machine.tmuxTmpdir } : null,
    } : null,
  };
}

function machineInfo(env = process.env) {
  let user = "";
  try { user = os.userInfo().username; } catch { /* no passwd entry in some containers */ }
  return { user, host: os.hostname(), target: String(env.NOYAU_SSH_TARGET || "").trim() || null, tmuxTmpdir: env.TMUX_TMPDIR || null };
}
