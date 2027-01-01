// SPDX-License-Identifier: AGPL-3.0-only
// Starting a playbook as a change an agent may ask its owner for (change-requests.js). One that needs the person's browser,
// their screen or a key created with them is only prepared: the card saves the choices, and the person presses Start in the playbook.
import { pick } from "../../packages/shared/playbook-plan.js";
import { changeError as fail, isPlain, nothingToChange, onlyKnown, outdatedEffect } from "./change-input.js";

const list = (value) => (Array.isArray(value) ? value : []);

// A choice among those the playbook offers. Free text would put the agent's words in the brief of the agents it starts.
function readChoice(setting, value) {
  const known = list(setting.options).map((option) => option.id);
  const wanted = setting.type === "multi" ? (typeof value === "string" ? value.split(",").map((item) => item.trim()) : list(value)) : [value];
  if (!["choice", "multi"].includes(setting.type) || !wanted.length || wanted.some((item) => !known.includes(item))) throw fail(`${setting.id} is ${setting.type === "multi" ? "one or more of" : "one of"}: ${known.join(", ") || "nothing an agent can choose"}.`);
  return setting.type === "multi" ? wanted : value;
}

export class PlaybookChange {
  // publishing(projectId): the networks Useful comments publishes on without asking, as its playbook would once started.
  constructor({ playbooks, project, publishing }) {
    Object.assign(this, { playbooks, project, publishing });
  }

  read(input) {
    if (!isPlain(input)) throw fail("Give the playbook to start.");
    onlyKnown(input, ["playbook", "settings"], "A playbook");
    const book = this.playbooks.books.get(String(input.playbook || ""));
    if (!book) throw fail(`Unknown playbook. Known: ${[...this.playbooks.books.keys()].join(", ")}.`);
    if (input.settings !== undefined && !isPlain(input.settings)) throw fail("settings is an object.");
    const settings = input.settings || {};
    onlyKnown(settings, list(book.settings).map(({ id }) => id), "This playbook");
    return { playbook: book.id, settings: Object.fromEntries(list(book.settings).filter(({ id }) => settings[id] !== undefined).map((setting) => [setting.id, readChoice(setting, settings[setting.id])])) };
  }

  describe(projectId) {
    return [...this.playbooks.books.values()].map((book) => {
      const run = this.playbooks.openRun(projectId, book.id);
      return {
        playbook: book.id, title: pick(book.title, "en"), summary: pick(book.summary, "en"), needsForm: Boolean(book.form), state: !run ? "none" : run.status === "paused" ? "paused" : run.launchedAt ? "running" : "prepared",
        settings: list(book.settings).map(({ id, type, question, options }) => ({ id, type, question: pick(question, "en"), options: list(options).map((option) => option.id) })),
      };
    });
  }

  plan(projectId, args, { profileId }) { return this.draft(projectId, args, profileId); }

  // Worked out again and started under the same lock: nothing moves between what the person read and what starts.
  apply(projectId, args, { profileId, isExpected, language }) {
    return this.playbooks.serial(projectId, async () => {
      const effect = await this.draft(projectId, args, profileId);
      if (!isExpected(effect)) throw outdatedEffect(effect);
      const { run } = await this.playbooks.applyNow(profileId, projectId, this.playbooks.book(args.playbook), args.settings);
      if (effect.opens) return { open: { run: run.id } };
      await this.playbooks.launchNow(projectId, run.id, { founderLanguage: language });
      return {};
    });
  }

  // On a run that is never saved.
  async draft(projectId, { playbook, settings }, profileId) {
    const book = this.playbooks.book(playbook);
    const title = pick(book.title, "en");
    if (book.form) throw fail(`${title} starts with a form (account, password) that only your owner fills in, in Playbooks.`, 409, "needs-form");
    if (this.playbooks.lacksFolder(book, this.project(projectId))) throw fail("This project has no folder, and this playbook writes files there. Your owner chooses one first.", 409, "no-folder");
    const existing = this.playbooks.openRun(projectId, playbook);
    if (existing?.status === "paused") throw fail(`${title} is paused in this project: your owner resumes it in Playbooks.`, 409, "paused");
    if (existing?.launchedAt) throw nothingToChange(`${title} is already running in this project.`);
    const run = existing ? { ...structuredClone(existing), settings: this.playbooks.cleanSettings(book, settings, existing.settings) } : this.playbooks.newRun(profileId, projectId, book, settings);
    await this.playbooks.takeStock(run);
    if (run.status === "done") throw nothingToChange(`Every step of ${title} is already done in this project.`);
    const lacking = this.playbooks.missingAccess(run, book);
    const missing = lacking.map(({ service }) => service);
    // A key its page creates with the person ("create") is theirs to start there too.
    const opens = this.playbooks.opensBrowser(run, book) || (missing.length > 0 && lacking.every(({ create }) => create));
    if (missing.length && !opens) throw fail(`Missing in this project's vault: ${missing.join(", ")}. Ask for it with vault request first.`, 409, "missing-access");
    const agents = list(await this.playbooks.deps.agents?.(projectId));
    return {
      playbook, title: book.title, opens, missing,
      choices: list(book.settings).map((setting) => ({ question: setting.question, answers: list(setting.options).filter(({ id }) => [run.settings[setting.id]].flat().includes(id)).map(({ label }) => label) })),
      agents: list(book.agents).map((role) => ({ title: role.title, existing: this.playbooks.candidatesFor(run, role, agents)[0]?.name || null })),
      automations: list(book.automations).map(({ name, trigger }) => ({ name, trigger })),
      warnings: list(book.warnings),
      publishing: book.panel === "comments" ? this.publishing(projectId) : [],
    };
  }
}
