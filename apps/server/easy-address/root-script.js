// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The one script run with administrator rights: it writes the files it was given and runs fixed commands. Every file is
// checked against what the plan read before the first write, and a failure puts everything back.
import crypto from "node:crypto";

/** Reads the script from its input. `-p`: ignores what the caller's environment would have it load. */
export const ROOT_SHELL = ["/bin/bash", "-p", "-s"];

const quote = (text) => `'${String(text).replaceAll("'", `'\\''`)}'`;
const base64 = (text) => Buffer.from(text, "utf8").toString("base64");
const digest = (text) => (text === null ? "absent" : crypto.createHash("sha256").update(text).digest("hex"));

/**
 * @typedef {{ path: string, before: string | null, after: string | null }} FileChange `null` content: the file does not exist.
 * @typedef {{ files: FileChange[], dirs?: string[], prepare?: string[], stop?: string[], start?: string[], isRemoval?: boolean }} Change
 */

const write = ({ path, content }) => (content === null ? `rm -f ${quote(path)}` : `put ${quote(path)} ${quote(base64(content))}`);

/** @param {Change} change `dirs` are the folders this change creates, or removes when it deletes their files. */
export function rootScript({ files, dirs = [], prepare = [], stop = [], start = [], isRemoval = false }) {
  const emptyDirs = dirs.map((dir) => `rmdir ${quote(dir)} 2>/dev/null || true`);
  return `PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
set -euo pipefail
umask 022
digest() { if [ -e "$1" ]; then sha256sum < "$1" | cut -d' ' -f1; else echo absent; fi; }
expect() { if [ -L "$1" ] || [ "$(digest "$1")" != "$2" ]; then echo "$1 changed meanwhile: nothing was done. Try again." >&2; exit 3; fi; }
# An existing file is rewritten in place: it keeps its owner, mode and security label.
put() { mkdir -p "$(dirname "$1")"; printf %s "$2" | base64 -d > "$1"; }
${files.map((file) => `expect ${quote(file.path)} ${digest(file.before)}`).join("\n")}
revert() {
${[...stop, ...files.map((file) => write({ path: file.path, content: file.before })), ...(isRemoval ? [] : emptyDirs), "systemctl daemon-reload || true"].map((line) => `  ${line}`).join("\n")}
}
trap 'code=$?; if [ "$code" -ne 0 ]; then set +e; revert; fi; exit "$code"' EXIT
${[...prepare, ...(isRemoval ? stop : []), ...files.map((file) => write({ path: file.path, content: file.after })), ...(isRemoval ? emptyDirs : []), ...start].join("\n")}
`;
}
