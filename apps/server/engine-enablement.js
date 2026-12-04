// SPDX-License-Identifier: AGPL-3.0-only
// Engines enabled for the whole instance. Without an explicit admin choice, an engine is enabled if detected or configured.
// A disabled engine is no longer offered (creation, selectors, guide); its existing agents stay readable.
import fs from "node:fs/promises";
import { writeJsonAtomic } from "./json-file.js";

export class EngineEnablement {
  // detected(id): true if the engine is installed or configured on this PC.
  constructor({ file, detected = () => false } = {}) {
    this.file = file;
    this.detected = detected;
    this.choices = {};
    this.queue = Promise.resolve();
  }

  async load() {
    if (!this.file) return this;
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, "utf8"));
      const engines = parsed?.engines && typeof parsed.engines === "object" ? parsed.engines : {};
      this.choices = Object.fromEntries(Object.entries(engines).filter(([, value]) => typeof value === "boolean"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return this;
  }

  explicit(id) { return Object.hasOwn(this.choices, id) ? this.choices[id] : null; }

  enabled(id) {
    if (!id || id === "shell") return true;
    const choice = this.explicit(id);
    return choice === null ? Boolean(this.detected(id)) : choice;
  }

  // Disabled ids among those given, to filter selectors client-side.
  disabled(ids) { return ids.filter((id) => !this.enabled(id)); }

  async set(id, value) {
    if (typeof id !== "string" || !/^[a-z][a-z0-9-]{0,40}$/.test(id)) throw Object.assign(new Error("Invalid engine."), { statusCode: 400 });
    if (value === null) delete this.choices[id];
    else this.choices[id] = Boolean(value);
    await this.persist();
    return this.enabled(id);
  }

  async persist() {
    if (!this.file) return;
    const write = this.queue.then(async () => {
      await writeJsonAtomic(this.file, { engines: this.choices }, { dirMode: 0o700 });
    });
    this.queue = write.catch(() => {});
    return write;
  }
}
