// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { canonicalModel, validateOverride } from "./usage-pricing.js";

export { canonicalModel, DEFAULT_PRICES, PRICE_FIELDS, priceUsage, validateOverride } from "./usage-pricing.js";

export class UsagePrices {
  constructor({ file }) {
    this.file = file;
    this.overrides = {};
  }

  async load() {
    const saved = await fs.readFile(this.file, "utf8").then(JSON.parse).catch(() => null);
    this.overrides = saved?.overrides && typeof saved.overrides === "object" ? saved.overrides : {};
  }

  async set(model, value) {
    const key = canonicalModel(model);
    const clean = validateOverride(key, value);
    if (clean === null) delete this.overrides[key];
    else this.overrides[key] = clean;
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    await fs.writeFile(temporary, JSON.stringify({ overrides: this.overrides }, null, 2), { mode: 0o600 });
    await fs.rename(temporary, this.file);
    return this.overrides;
  }
}
