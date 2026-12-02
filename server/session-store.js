// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";

export class SessionStore {
  constructor(file) {
    this.file = file;
    // Keys can come from requests (ids, profile names): no prototype, so "__proto__" or "constructor" are plain missing keys.
    this.data = Object.create(null);
    this.queue = Promise.resolve();
  }

  async load() {
    try {
      this.data = Object.assign(Object.create(null), JSON.parse(await fs.readFile(this.file, "utf8")));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }

  get(id) {
    return Object.hasOwn(this.data, id) ? this.data[id] || null : null;
  }

  all() {
    return this.data;
  }

  async set(id, value) {
    this.data[id] = value;
    this.onChange?.(id, value);
    await this.persist();
  }

  async remove(id) {
    delete this.data[id];
    await this.persist();
  }

  async setMany(entries) {
    for (const [id, value] of entries) {
      this.data[id] = value;
      this.onChange?.(id, value);
    }
    await this.persist();
  }

  async persist() {
    const write = this.queue.then(async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
      const temporary = `${this.file}.tmp`;
      await fs.writeFile(temporary, `${JSON.stringify(this.data, null, 2)}\n`, { mode: 0o600 });
      await fs.rename(temporary, this.file);
    });
    // One failed write (e.g. ENOSPC) must not poison every later persist.
    this.queue = write.catch(() => {});
    return write;
  }
}
