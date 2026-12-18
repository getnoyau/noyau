// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Long-lived Claude sign-in (`claude setup-token`, about a year) of a settings account, sealed beside its folder's other files.
// Nothing here ever puts the token in a command line, a log or a clear-text file.
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { SecretBox, writePrivate } from "./secret-box.js";

// Claude Code announces "1-year" and prints no exact date.
const TOKEN_LIFE_MS = 365 * 86_400_000;
const RUN_SCRIPT = path.join(import.meta.dirname, "claude-token-run.js");

export const tokenFile = (dir) => path.join(dir, ".noyau-oauth");
const boxFor = (dir) => new SecretBox(path.join(dir, "..", `.${path.basename(dir)}.key`));

/** organizationId: whose subscription the token belongs to, as Anthropic answered it (null when it could not be asked). */
export async function saveToken(dir, accessToken, { organizationId = null, now = Date.now() } = {}) {
  const box = boxFor(dir);
  await box.load();
  await writePrivate(tokenFile(dir), box.seal(JSON.stringify({ accessToken, organizationId, expiresAt: now + TOKEN_LIFE_MS })));
}

/** The account's token, or null when there is none, it is past its end date, or it cannot be opened (the usual sign-in then applies). */
export async function readToken(dir, now = Date.now()) {
  const sealed = await fs.readFile(tokenFile(dir), "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!sealed) return null;
  const box = boxFor(dir);
  await box.load();
  const opened = box.open(sealed);
  const token = opened ? JSON.parse(opened) : null;
  return token && token.expiresAt > now ? token : null;
}

/** The same command started through the helper that hands the account's token to Claude Code; unchanged without a token. */
export const withToken = (command, dir) => (dir && existsSync(tokenFile(dir)) ? [process.execPath, RUN_SCRIPT, dir, ...command] : command);
