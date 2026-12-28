// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// An agent whose CLI is not on this computer is never launched: it stays listed, asleep, and says why.
import fs from "node:fs/promises";
import path from "node:path";
import { engineEntry, isGenericEngine } from "./engine-registry.js";
import { assistantLabel } from "./sessions/assistants.js";

export const ENGINE_MISSING = "engine_not_installed";

export class EngineMissingError extends Error {
  constructor(assistant) {
    super(`${assistantLabel(assistant)} is not installed on this computer.`);
    this.engine = assistant;
    this.statusCode = 409;
    this.publicCode = ENGINE_MISSING;
  }
}

const executable = (file) => fs.access(file, fs.constants.X_OK).then(() => true, () => false);

// commands: the absolute paths found at boot (a bare name when none was). find: searches again, so that a CLI installed
// or moved since is used; without it nothing is checked.
export async function isEngineMissing(assistant, { commands, find, engineBinary }) {
  if (assistant === "shell") return false;
  if (isGenericEngine(assistant)) {
    const engine = engineEntry(assistant);
    return Boolean(engineBinary) && !engine.custom && !engine.acp && !engineBinary(assistant);
  }
  if (!find) return false;
  const command = commands[assistant];
  if (command && path.isAbsolute(command) && await executable(command)) return false;
  const found = await find(assistant);
  if (!found) return true;
  commands[assistant] = found;
  return false;
}
