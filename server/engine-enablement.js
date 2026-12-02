// SPDX-License-Identifier: AGPL-3.0-only
// Moteurs actifs pour toute l'instance. Sans choix explicite de l'admin, un moteur est actif s'il est détecté ou configuré.
// Un moteur désactivé n'est plus proposé (création, sélecteurs, guide) ; ses agents existants restent lisibles.
import fs from "node:fs/promises";
import path from "node:path";

export class EngineEnablement {
  // detected(id) : vrai si le moteur est installé ou configuré sur ce PC.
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

  // Liste des identifiants désactivés parmi ceux donnés, pour filtrer les sélecteurs côté client.
  disabled(ids) { return ids.filter((id) => !this.enabled(id)); }

  async set(id, value) {
    if (typeof id !== "string" || !/^[a-z][a-z0-9-]{0,40}$/.test(id)) throw Object.assign(new Error("Moteur invalide."), { statusCode: 400 });
    if (value === null) delete this.choices[id];
    else this.choices[id] = Boolean(value);
    await this.persist();
    return this.enabled(id);
  }

  async persist() {
    if (!this.file) return;
    const write = this.queue.then(async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
      const temporary = `${this.file}.tmp`;
      await fs.writeFile(temporary, `${JSON.stringify({ engines: this.choices }, null, 2)}\n`, { mode: 0o600 });
      await fs.rename(temporary, this.file);
    });
    this.queue = write.catch(() => {});
    return write;
  }
}
