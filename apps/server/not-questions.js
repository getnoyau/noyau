// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs";
import path from "node:path";
import { normalizeQuestion } from "../../packages/shared/conversation-timeline.js";

const MAX_ITEMS = 400;

// Phrases the founder flagged as "not a question": hidden everywhere and shown to the classifier as examples.
export class NotQuestionsStore {
  constructor({ dataDir }) {
    this.file = path.join(dataDir, "not-questions.json");
    this.items = null;
  }

  list() {
    if (!this.items) {
      try { this.items = JSON.parse(fs.readFileSync(this.file, "utf8")).items.filter((item) => typeof item?.text === "string"); }
      catch { this.items = []; }
    }
    return this.items;
  }

  ignored() {
    return new Set(this.list().map((item) => normalizeQuestion(item.text)));
  }

  examples(limit = 20) {
    return this.list().slice(-limit).map((item) => item.text);
  }

  add(text) {
    const clean = String(text || "").replace(/\s+/g, " ").trim().slice(0, 500);
    if (clean.length < 3) throw Object.assign(new Error("Question vide."), { status: 400 });
    const key = normalizeQuestion(clean);
    const items = this.list().filter((item) => normalizeQuestion(item.text) !== key);
    items.push({ text: clean, at: new Date().toISOString() });
    this.items = items.slice(-MAX_ITEMS);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ items: this.items }, null, 2));
    fs.renameSync(tmp, this.file);
    return clean;
  }

  remove(text) {
    const key = normalizeQuestion(text);
    const before = this.list().length;
    this.items = this.list().filter((item) => normalizeQuestion(item.text) !== key);
    if (this.items.length !== before) {
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ items: this.items }, null, 2));
      fs.renameSync(tmp, this.file);
    }
  }
}
