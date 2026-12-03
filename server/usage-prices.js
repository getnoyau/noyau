// SPDX-License-Identifier: AGPL-3.0-only
import { canonicalModel, validateOverride } from "./usage-pricing.js";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";

export { canonicalModel, DEFAULT_PRICES, PRICE_FIELDS, priceUsage, validateOverride } from "./usage-pricing.js";

export class UsagePrices {
  constructor({ file }) {
    this.file = file;
    this.overrides = {};
  }

  async load() {
    const saved = await readJsonFile(this.file, null).catch(() => null);
    this.overrides = saved?.overrides && typeof saved.overrides === "object" ? saved.overrides : {};
  }

  async set(model, value) {
    const key = canonicalModel(model);
    const clean = validateOverride(key, value);
    if (clean === null) delete this.overrides[key];
    else this.overrides[key] = clean;
    await writeJsonAtomic(this.file, { overrides: this.overrides }, { newline: false });
    return this.overrides;
  }
}
