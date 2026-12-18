// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// "Work on it": editor URIs, SSH, tmux attach and clone commands for a session or project folder.
// Shared by the server route (credential stripping) and the client dialog (command building).

const SAFE_WORD = /^[A-Za-z0-9_./:@%+=,-]+$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const TMUX_NAME = /^[A-Za-z0-9_-]{1,80}$/;

// POSIX single-quote escaping; plain words stay readable.
export function shellQuote(value) {
  const text = String(value ?? "");
  if (text && SAFE_WORD.test(text)) return text;
  return `'${text.replace(/'/g, "'\\''")}'`;
}

// An absolute path without control characters (a newline would end the remote command).
export function usablePath(value) {
  const text = String(value || "").replace(/\\/g, "/");
  return text.startsWith("/") && !CONTROL.test(text) ? text : null;
}

// user@host[:port] or host[:port]; anything that could inject ssh options or shell syntax is refused.
export function parseSshTarget(value) {
  const match = String(value || "").trim().match(/^(?:([A-Za-z0-9._][A-Za-z0-9._-]{0,63})@)?([A-Za-z0-9][A-Za-z0-9.-]{0,252}|\[[0-9A-Fa-f:.]+\])(?::(\d{1,5}))?$/);
  if (!match) return null;
  const port = match[3] ? Number(match[3]) : null;
  if (port !== null && (port < 1 || port > 65535)) return null;
  return { user: match[1] || null, host: match[2], port };
}

function sshPrefix(target) {
  const parsed = parseSshTarget(target);
  if (!parsed) return null;
  const destination = parsed.user ? `${parsed.user}@${parsed.host}` : parsed.host;
  return `ssh -t${parsed.port && parsed.port !== 22 ? ` -p ${parsed.port}` : ""} ${destination}`;
}

// Lands in the folder with a login shell: ssh -t user@host 'cd /path && exec "$SHELL" -l'
export function sshCommand({ target, path }) {
  const prefix = sshPrefix(target);
  const folder = usablePath(path);
  if (!prefix || !folder) return null;
  return `${prefix} ${shellQuote(`cd ${shellQuote(folder)} && exec "$SHELL" -l`)}`;
}

// Attaches to the agent's own tmux session (Noyau runs tmux on its default socket, session name = agent id).
export function tmuxAttachCommand({ target, session, tmpdir = null }) {
  const prefix = sshPrefix(target);
  if (!prefix || !TMUX_NAME.test(String(session || ""))) return null;
  const dir = tmpdir ? usablePath(tmpdir) : null;
  const remote = `${dir ? `TMUX_TMPDIR=${shellQuote(dir)} ` : ""}tmux attach -t ${session}`;
  return `${prefix} ${shellQuote(remote)}`;
}

// Remote URL safe to show: no user, password or token, no query; local paths and unknown schemes are dropped.
export function stripUrlCredentials(value) {
  const text = String(value || "").trim();
  if (!text || CONTROL.test(text)) return null;
  // scp-like git@host:org/repo.git: the user is a fixed login name, never a secret.
  const scp = text.match(/^([A-Za-z0-9._-]+@)?([A-Za-z0-9.-]+):(?!\/\/)([^\s]+)$/);
  if (scp && !/^[A-Za-z]:/.test(text)) return scp[3].includes("@") ? null : `${scp[1] || ""}${scp[2]}:${scp[3]}`;
  let url;
  try { url = new URL(text); } catch { return null; }
  if (!["https:", "http:", "ssh:", "git:"].includes(url.protocol) || !url.hostname) return null;
  if (url.protocol === "ssh:") { url.password = ""; } else { url.username = ""; url.password = ""; }
  url.search = "";
  url.hash = "";
  return url.toString();
}

function repoFolder(remote) {
  const name = String(remote || "").replace(/[?#].*$/, "").replace(/\/+$/, "").split(/[/:]/).pop()?.replace(/\.git$/, "") || "";
  return /^[A-Za-z0-9._-]+$/.test(name) && !/^\.+$/.test(name) ? name : "repo";
}

// git clone <url> && cd <folder> && git checkout <branch>
export function cloneCommand({ remote, branch = null }) {
  const url = stripUrlCredentials(remote);
  if (!url) return null;
  const folder = repoFolder(url);
  const steps = [`git clone ${shellQuote(url)}`, `cd ${shellQuote(folder)}`];
  if (branch && branch !== "HEAD" && !String(branch).startsWith("-") && !CONTROL.test(branch)) steps.push(`git checkout ${shellQuote(branch)}`);
  return steps.join(" && ");
}

export const EDITOR_SCHEMES = {
  vscode: { label: "VS Code", scheme: "vscode", cli: "code" },
  "vscode-insiders": { label: "VS Code Insiders", scheme: "vscode-insiders", cli: "code-insiders" },
  cursor: { label: "Cursor", scheme: "cursor", cli: "cursor" },
  windsurf: { label: "Windsurf", scheme: "windsurf", cli: "windsurf" },
};

export const isLoopbackHost = (hostname) => ["localhost", "127.0.0.1", "::1", "[::1]"].includes(String(hostname || ""));

export function effectiveEditorMode(mode, hostname) {
  return mode === "auto" || !mode ? (isLoopbackHost(hostname) ? "local" : "ssh") : mode;
}

export function buildEditorUri({ cwd, editor = "vscode", mode = "auto", sshTarget = "", tunnelName = "", hostname = "" }) {
  const normalized = String(cwd || "").replace(/\\/g, "/");
  const cleanCwd = encodeURI(normalized.startsWith("/") ? normalized : `/${normalized}`);
  const scheme = EDITOR_SCHEMES[editor]?.scheme || "vscode";
  const effective = effectiveEditorMode(mode, hostname);
  if (effective === "local") return `${scheme}://file${cleanCwd}`;
  if (effective === "tunnel") return `${scheme}://vscode-remote/tunnel+${encodeURIComponent(tunnelName || hostname)}${cleanCwd}`;
  return `${scheme}://vscode-remote/ssh-remote+${sshTarget || hostname}${cleanCwd}`;
}

export function editorCliCommand({ cwd, editor = "vscode", mode = "auto", sshTarget = "", tunnelName = "", hostname = "" }) {
  const folder = usablePath(cwd);
  if (!folder) return null;
  const cli = EDITOR_SCHEMES[editor]?.cli || "code";
  const effective = effectiveEditorMode(mode, hostname);
  if (effective === "local") return `${cli} ${shellQuote(folder)}`;
  if (effective === "tunnel") return `${cli} --remote ${shellQuote(`tunnel+${tunnelName || hostname}`)} ${shellQuote(folder)}`;
  return `${cli} --remote ${shellQuote(`ssh-remote+${sshTarget || hostname}`)} ${shellQuote(folder)}`;
}
