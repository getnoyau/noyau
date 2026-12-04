// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { logSwallowed, swallow } from "../observability.js";

const SSH_KEY_TYPES = new Set([
  "ssh-ed25519",
  "ssh-rsa",
  "ecdsa-sha2-nistp256",
  "ecdsa-sha2-nistp384",
  "ecdsa-sha2-nistp521",
  "sk-ssh-ed25519@openssh.com",
  "sk-ecdsa-sha2-nistp256@openssh.com",
]);
const SSH_DIR_MODE = 0o700;
const KEY_FILE_MODE = 0o600;

const sshDir = () => path.join(os.homedir(), ".ssh");
const authorizedKeysPath = () => path.join(sshDir(), "authorized_keys");

// Two lines are the same key when type and key body match; the comment may differ.
function sameKey(a, b) {
  const [typeA, bodyA] = a.split(/\s+/);
  const [typeB, bodyB] = b.split(/\s+/);
  return typeA === typeB && bodyA === bodyB;
}

export function validPublicKeys(rawKey) {
  const keys = [];
  for (const raw of rawKey.split(/[\r\n]+/)) {
    const line = raw.trim();
    const parts = line.split(/\s+/);
    if (line && parts.length >= 2 && SSH_KEY_TYPES.has(parts[0])) keys.push(line);
  }
  return keys;
}

export async function countAuthorizedKeys() {
  let count = 0;
  try {
    const content = await fs.readFile(authorizedKeysPath(), "utf8");
    for (const line of content.split("\n")) {
      if (line.trim() && !line.trim().startsWith("#")) count += 1;
    }
  } catch {
    // No authorized_keys yet: zero keys.
  }
  return count;
}

// Appends the keys not already present; returns how many were added and the new total.
export async function addAuthorizedKeys(keys) {
  const file = authorizedKeysPath();
  await fs.mkdir(sshDir(), { recursive: true, mode: SSH_DIR_MODE });
  let existingContent = "";
  try {
    existingContent = await fs.readFile(file, "utf8");
  } catch (error) {
    logSwallowed("sshKey.read", error, { ignore: ["ENOENT"] });
  }
  const existingLines = existingContent.split("\n").map((line) => line.trim()).filter(Boolean);
  const added = keys.filter((key) => !existingLines.some((existing) => sameKey(existing, key)));
  if (added.length) {
    const kept = existingContent.trimEnd();
    const newContent = (kept ? `${kept}\n` : "") + added.join("\n") + "\n";
    await fs.writeFile(file, newContent, { mode: KEY_FILE_MODE });
    await fs.chmod(file, KEY_FILE_MODE).catch(swallow("ssh.authorized-keys.chmod"));
  }
  return { added: added.length, total: existingLines.length + added.length };
}
