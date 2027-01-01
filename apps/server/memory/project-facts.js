// SPDX-License-Identifier: AGPL-3.0-only
// Facts shared by the agents of a project: one subject (key), one active fact. A new fact replaces the old one, which is archived;
// a state expires; a constraint is only lifted by a person; one the repository contradicts is marked, then archived. No model is called.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { publicError } from "../http-error.js";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { searchByWords, similarity } from "./fact-search.js";

export const FACT_KINDS = ["constraint", "state", "decision", "howto"];
export const FACT_MAX_CHARS = 400;
export const MAX_ACTIVE_FACTS = 60;
const MAX_ARCHIVED = 500;
const MAX_FILES = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const STATE_TTL_DAYS = 7;
const MAX_TTL_DAYS = 365;
const DOUBT_DAYS = 14;
const DOUBTS_SHOWN = 2;
const PROOF_MAX_CHARS = 200;
const SIMILAR_FROM = 0.35;
const KEY = /^[a-z0-9][a-z0-9._-]{1,59}$/;
const COMMIT = /^[a-f0-9]{7,40}$/i;
const PROJECT_ID = /^[a-zA-Z0-9_-]{1,100}$/;

const refuse = (code, message, status = 400) => { throw publicError(code, message, status); };
const flat = (text) => String(text || "").replace(/\s+/g, " ").trim();
const newId = () => `f_${crypto.randomBytes(4).toString("hex")}`;
const inScope = (visibility, profileId) => (fact) => fact.visibility === visibility && (visibility === "project" || fact.source.profileId === profileId);
// What a person wrote, chose, confirmed or pinned, and every constraint: an agent asks before changing or archiving it.
const needsPerson = (fact) => fact.kind === "constraint" || Boolean(fact.isPinned || fact.source.isPerson || fact.source.approvedBy);
// "Still true" starts the same duration again.
const renewedExpiry = (fact, now) => (fact.expiresAt ? new Date(now + Math.max(DAY_MS, Date.parse(fact.expiresAt) - Date.parse(fact.verifiedAt))).toISOString() : null);
const canSee = (fact, profileId) => fact.visibility !== "private" || (Boolean(profileId) && fact.source.profileId === profileId);
const reasonKey = ({ kind, name }) => `${kind}:${name}`;
// Whoever vouches for a fact answers the reasons it carries: the same ones never come back against it.
function vouch(fact) {
  const { doubt, ...kept } = fact;
  return doubt ? { ...kept, vouched: [...new Set([...(fact.vouched || []), ...doubt.reasons.map(reasonKey)])] } : kept;
}
const withoutDoubt = ({ doubt: _doubt, ...fact }) => fact;
const blank = () => ({ version: 1, revision: 0, facts: [], archived: [] });
const isStore = (value) => Array.isArray(value?.facts) && Array.isArray(value?.archived);

function expiryOf(kind, days, now) {
  const chosen = days === undefined || days === null || days === "" ? (kind === "state" ? STATE_TTL_DAYS : null) : Number(days);
  if (chosen === null) return null;
  if (!Number.isFinite(chosen) || chosen <= 0 || chosen > MAX_TTL_DAYS) refuse("memory-fact-expiry", `Expiry: between 1 and ${MAX_TTL_DAYS} days.`);
  return new Date(now + chosen * DAY_MS).toISOString();
}

function evidenceOf({ commit, files }) {
  const list = (Array.isArray(files) ? files : files ? [files] : []).map((file) => String(file).trim()).filter(Boolean);
  if (commit && !COMMIT.test(String(commit))) refuse("memory-fact-commit", "Commit: 7 to 40 hexadecimal characters.");
  if (list.length > MAX_FILES || list.some((file) => file.length > 300 || path.isAbsolute(file) || file.split(/[\\/]/).includes(".."))) refuse("memory-fact-files", `Files: up to ${MAX_FILES} paths, relative to the project folder.`);
  return { commit: commit ? String(commit).toLowerCase() : null, files: list };
}

export class ProjectFacts {
  // checkEvidence(projectId, facts): ids of the facts whose commit or file no longer exists.
  constructor({ root, redact = (text) => text, checkEvidence = async () => new Set(), now = () => Date.now() }) {
    Object.assign(this, { root, redact, checkEvidence, now });
    this.loaded = new Map();
    this.queues = new Map();
  }

  file(projectId) {
    if (!PROJECT_ID.test(String(projectId || ""))) refuse("memory-project-missing", "This agent has no project: its facts have nowhere to go. Use a note instead.");
    return path.join(this.root, `${projectId}.json`);
  }

  async load(projectId) {
    const file = this.file(projectId);
    const cached = this.loaded.get(projectId);
    if (cached) return cached;
    let data = await readJsonFile(file, null);
    if (!isStore(data)) data = await readJsonFile(`${file}.prev`, null);
    if (!isStore(data)) data = blank();
    this.loaded.set(projectId, data);
    return data;
  }

  // One change at a time per project; memory only follows once the file is written.
  async update(projectId, change) {
    const previous = this.queues.get(projectId) || Promise.resolve();
    const operation = previous.catch(() => {}).then(async () => {
      const current = await this.load(projectId);
      const next = structuredClone(current);
      const result = await change(next);
      next.revision += 1;
      next.archived = next.archived.slice(-MAX_ARCHIVED);
      const file = this.file(projectId);
      await fs.copyFile(file, `${file}.prev`).catch((error) => { if (error.code !== "ENOENT") throw error; });
      await writeJsonAtomic(file, next, { dirMode: 0o700 });
      this.loaded.set(projectId, next);
      return result;
    });
    const tail = operation.catch(() => {});
    this.queues.set(projectId, tail);
    void tail.then(() => { if (this.queues.get(projectId) === tail) this.queues.delete(projectId); });
    return operation;
  }

  // "current", or why the fact must be checked before anyone relies on it.
  statusOf(fact, missing) {
    if (fact.expiresAt && Date.parse(fact.expiresAt) <= this.now()) return "expired";
    if (missing.has(fact.id)) return "unproven";
    return fact.doubt ? "outdated" : "current";
  }

  async list(projectId, profileId) {
    const { facts } = await this.load(projectId);
    const visible = facts.filter((fact) => canSee(fact, profileId));
    const missing = await this.checkEvidence(projectId, visible.filter((fact) => fact.source.commit || fact.source.files?.length)).catch(() => new Set());
    return visible.map((fact) => ({ ...fact, status: this.statusOf(fact, missing) }));
  }

  // A person always sees which fact they replace: naming another one, or none, changes nothing.
  assertReplaces(existing, replaces) {
    if ((existing?.id || null) === (replaces || null)) return;
    refuse("memory-fact-in-use", existing ? `The subject ${existing.key} already has a fact. Check the fact it would replace, then try again.` : "The fact to replace changed meanwhile. Check it, then try again.", 409);
  }

  assertNoDuplicate(data, isInScope, text, ...except) {
    const duplicate = data.facts.find((fact) => !except.includes(fact) && isInScope(fact) && flat(fact.text).toLowerCase() === text.toLowerCase());
    if (duplicate) refuse("memory-fact-duplicate", `This fact already exists as ${duplicate.key} (${duplicate.id}).`, 409);
  }

  assertRoom(data, isInScope, now) {
    const active = data.facts.filter((fact) => isInScope(fact) && !(fact.expiresAt && Date.parse(fact.expiresAt) <= now));
    if (active.length < MAX_ACTIVE_FACTS) return;
    const oldest = active.filter((fact) => fact.kind !== "constraint").sort((a, b) => a.verifiedAt.localeCompare(b.verifiedAt)).slice(0, 5).map((fact) => `${fact.key} (${fact.id})`);
    refuse("memory-facts-full", `This project already has ${MAX_ACTIVE_FACTS} facts. Archive or merge some first, for example: ${oldest.join(", ")}.`, 409);
  }

  /** caller: { profileId, agentId, name, isPerson }. input.replaces: id of the fact a person agreed to replace. Returns { fact, replaced, similar } or { request } when a person must agree. */
  async set(projectId, input, caller) {
    const key = String(input.key || "").trim().toLowerCase();
    const text = this.redact(flat(input.text));
    if (!KEY.test(key)) refuse("memory-fact-key", "Key: 2 to 60 lowercase letters, digits, dots or dashes, for example release.live.");
    if (!text || text.length > FACT_MAX_CHARS) refuse("memory-fact-text", `A fact is 1 to ${FACT_MAX_CHARS} characters. Split it, or keep the detail in the repository and name the file.`);
    const evidence = evidenceOf(input);
    return this.update(projectId, (data) => {
      const now = this.now();
      const at = new Date(now).toISOString();
      const visibility = input.visibility === "private" ? "private" : "project";
      const sameScope = inScope(visibility, caller.profileId);
      const existing = data.facts.find((fact) => fact.key === key && sameScope(fact));
      const kind = input.kind || existing?.kind || "decision";
      if (!FACT_KINDS.includes(kind)) refuse("memory-fact-kind", `Kind: ${FACT_KINDS.join(", ")}.`);
      if (caller.isPerson) this.assertReplaces(existing, input.replaces);
      this.assertNoDuplicate(data, sameScope, text, existing);
      const expiresAt = expiryOf(kind, input.days, now);
      const isSame = existing && existing.kind === kind && flat(existing.text) === text;
      if (existing && !caller.isPerson && needsPerson(existing)) {
        const isTimed = ![undefined, null, ""].includes(input.days);
        // An earlier end would lift the fact later without anyone deciding.
        const endsSooner = isTimed && (!existing.expiresAt || expiresAt < existing.expiresAt);
        if (!isSame || endsSooner) return this.askPerson(existing, { action: "replace", kind, text, expiresAt, evidence }, caller, at);
        // Repeated by an agent, the fact stays the person's: same source, same pin, only checked again.
        Object.assign(existing, { expiresAt: isTimed ? expiresAt : renewedExpiry(existing, now), verifiedAt: at, source: { ...existing.source, confirmedBy: caller.name || null } });
        return { fact: existing, replaced: null, similar: [] };
      }
      if (!existing) this.assertRoom(data, sameScope, now);
      const fact = {
        id: newId(), key, kind, text, visibility, expiresAt, supersedes: existing?.id || null, createdAt: at, verifiedAt: at, isPinned: Boolean(existing?.isPinned),
        source: { agentId: caller.agentId || null, agent: caller.name || null, isPerson: Boolean(caller.isPerson), profileId: caller.profileId || null, ...evidence },
      };
      // An agent that repeats the same words proves nothing: the mark and its delay stay.
      if (isSame) Object.assign(fact, caller.isPerson ? { vouched: vouch(existing).vouched } : { doubt: existing.doubt, vouched: existing.vouched });
      if (existing) this.archiveIn(data, existing, isSame ? "refreshed" : "replaced", at, fact.id);
      data.facts.push(fact);
      const similar = existing ? [] : data.facts.filter((other) => other !== fact && canSee(other, caller.profileId) && similarity(`${other.key} ${other.text}`, `${key} ${text}`) >= SIMILAR_FROM).slice(0, 3).map(({ id, key: otherKey, text: otherText }) => ({ id, key: otherKey, text: otherText }));
      return { fact, replaced: existing && !isSame ? existing.id : null, similar };
    });
  }

  /** A person corrects the words or the kind of a fact. Its expiry, evidence and last check stay: rewording proves nothing new. */
  async edit(projectId, id, input, caller) {
    if (!caller.isPerson) refuse("memory-person-only", "Only a person signed in to Noyau can do this.", 403);
    const text = this.redact(flat(input.text));
    if (!text || text.length > FACT_MAX_CHARS) refuse("memory-fact-text", `A fact is 1 to ${FACT_MAX_CHARS} characters. Split it, or keep the detail in the repository and name the file.`);
    return this.update(projectId, (data) => {
      const { request: _request, ...old } = this.find(data, id, caller.profileId);
      const kind = input.kind || old.kind;
      if (!FACT_KINDS.includes(kind)) refuse("memory-fact-kind", `Kind: ${FACT_KINDS.join(", ")}.`);
      const now = this.now();
      const at = new Date(now).toISOString();
      this.assertNoDuplicate(data, inScope(old.visibility, old.source.profileId), text, data.facts.find((fact) => fact.id === old.id));
      // Only a change of kind touches the expiry: a state needs one, and what was a state loses it.
      const expiresAt = kind === old.kind ? old.expiresAt : kind === "state" ? old.expiresAt || expiryOf(kind, null, now) : old.kind === "state" ? null : old.expiresAt;
      const fact = { ...withoutDoubt(old), id: newId(), kind, text, expiresAt, supersedes: old.id, createdAt: at, source: { ...old.source, agentId: null, agent: caller.name || null, isPerson: true } };
      this.archiveIn(data, old, "replaced", at, fact.id);
      data.facts.push(fact);
      return { fact, replaced: old.id };
    });
  }

  /** Brings an archived fact back as it was, now approved by this person. One whose expiry has passed comes back as expired, to be checked. */
  async restore(projectId, id, replaces, caller) {
    if (!caller.isPerson) refuse("memory-person-only", "Only a person signed in to Noyau can do this.", 403);
    return this.update(projectId, (data) => {
      const old = data.archived.findLast((item) => item.id === id && canSee(item, caller.profileId)) || refuse("memory-fact-not-found", "Fact not found.", 404);
      const isInScope = inScope(old.visibility, old.source.profileId);
      const existing = data.facts.find((fact) => fact.key === old.key && isInScope(fact));
      const now = this.now();
      const at = new Date(now).toISOString();
      this.assertReplaces(existing, replaces);
      this.assertNoDuplicate(data, isInScope, flat(old.text), existing);
      if (!existing) this.assertRoom(data, isInScope, now);
      const { archivedAt: _archivedAt, reason: _reason, supersededBy: _supersededBy, ...kept } = old;
      const fact = { ...vouch(kept), id: newId(), supersedes: existing?.id || null, isPinned: Boolean(kept.isPinned || existing?.isPinned), source: { ...kept.source, approvedBy: caller.profileId } };
      data.archived = data.archived.filter((item) => item !== old);
      if (existing) this.archiveIn(data, existing, "replaced", at, fact.id);
      data.facts.push(fact);
      return { fact, replaced: existing?.id || null };
    });
  }

  archiveIn(data, fact, reason, at, by = null) {
    data.facts = data.facts.filter((item) => item.id !== fact.id);
    const { request: _request, ...kept } = fact;
    // Writing the same fact again only refreshes its date.
    if (reason !== "refreshed") data.archived.push({ ...kept, archivedAt: at, reason, supersededBy: by });
  }

  askPerson(fact, change, caller, at) {
    fact.request = { ...change, at, by: { agentId: caller.agentId || null, name: caller.name || null, sessionId: caller.sessionId || null, profileId: caller.profileId || null } };
    return { request: { factId: fact.id, key: fact.key, action: change.action } };
  }

  find(data, id, profileId) {
    const fact = data.facts.find((item) => (item.id === id || item.key === id) && canSee(item, profileId));
    return fact || refuse("memory-fact-not-found", "Fact not found.", 404);
  }

  /** A person's word is enough. An agent shows what it checked, and never confirms a constraint. input: { commit, files, proof }, proof being the command it ran. */
  async confirm(projectId, id, caller, input = {}) {
    const evidence = evidenceOf(input);
    const proof = this.redact(flat(input.proof)).slice(0, PROOF_MAX_CHARS) || null;
    if (!caller.isPerson) await this.assertProven(projectId, evidence, proof);
    return this.update(projectId, (data) => {
      const fact = this.find(data, id, caller.profileId);
      if (!caller.isPerson && fact.kind === "constraint") refuse("memory-constraint-person", "Only a person confirms a constraint. It applies as it is, even when it is marked as out of date.", 403);
      const now = this.now();
      const next = {
        ...vouch(fact), expiresAt: renewedExpiry(fact, now), verifiedAt: new Date(now).toISOString(),
        // Whoever confirms vouches for the fact as it is now: an evidence that is gone no longer counts against it.
        source: { ...fact.source, ...evidence, proof, confirmedBy: caller.name || null, ...(caller.isPerson ? { approvedBy: caller.profileId } : {}) },
      };
      data.facts[data.facts.indexOf(fact)] = next;
      return { fact: next };
    });
  }

  async assertProven(projectId, evidence, proof) {
    if (!evidence.commit && !evidence.files.length && !proof) refuse("memory-proof-missing", 'Say what you checked: --commit <sha>, --file <path> or --proof "the command you ran".');
    const missing = await this.checkEvidence(projectId, [{ id: `proof-${newId()}`, source: evidence }]);
    if (missing.size) refuse("memory-proof-not-found", "This commit or file does not exist in the project folder.");
  }

  /** Every active fact, private ones included: for the check only, never for a reader. */
  async all(projectId) {
    return (await this.load(projectId)).facts;
  }

  /**
   * What the check found: fact id -> reasons, for the facts it could compare with the repository. Call it only after a check that
   * worked, on a day when the project was at work: each such day brings a marked fact closer to the archive.
   */
  async review(projectId, found) {
    const today = new Date(this.now()).toISOString().slice(0, 10);
    const marks = new Map();
    for (const fact of (await this.load(projectId)).facts) {
      if (!found.has(fact.id)) continue;
      const reasons = found.get(fact.id).filter((reason) => !fact.vouched?.includes(reasonKey(reason)));
      const isKnown = reasons.length === (fact.doubt?.reasons.length || 0) && reasons.every((reason) => fact.doubt?.reasons.some((other) => reasonKey(other) === reasonKey(reason)));
      if (isKnown && (!reasons.length || fact.doubt.lastDay === today)) continue;
      // Another reason is news to the agents: the delay starts again.
      marks.set(fact.id, { verifiedAt: fact.verifiedAt, doubt: reasons.length ? { reasons, since: isKnown ? fact.doubt.since : today, lastDay: today, days: isKnown ? fact.doubt.days + 1 : 1 } : null });
    }
    if (!marks.size) return;
    await this.update(projectId, (data) => {
      for (const fact of [...data.facts]) {
        const mark = marks.get(fact.id);
        // Confirmed during the check: that answer wins.
        if (!mark || mark.verifiedAt !== fact.verifiedAt) continue;
        if (mark.doubt) fact.doubt = mark.doubt; else delete fact.doubt;
        if (mark.doubt?.days > DOUBT_DAYS && !needsPerson(fact)) this.archiveIn(data, fact, "outdated", new Date(this.now()).toISOString());
      }
    });
  }

  async archive(projectId, id, caller) {
    return this.update(projectId, (data) => {
      const fact = this.find(data, id, caller.profileId);
      const at = new Date(this.now()).toISOString();
      if (!caller.isPerson && needsPerson(fact)) return this.askPerson(fact, { action: "archive" }, caller, at);
      this.archiveIn(data, fact, "archived", at);
      return { archived: fact.id };
    });
  }

  /** A pinned fact comes first in what agents receive. Only a person pins. */
  async pin(projectId, id, isPinned, caller) {
    if (!caller.isPerson) refuse("memory-person-only", "Only a person signed in to Noyau can do this.", 403);
    return this.update(projectId, (data) => {
      const fact = this.find(data, id, caller.profileId);
      fact.isPinned = isPinned;
      return { fact };
    });
  }

  async archived(projectId, profileId) {
    return (await this.load(projectId)).archived.filter((fact) => canSee(fact, profileId));
  }

  /** Facts an agent asks to change or archive. */
  async requests(projectId, profileId) {
    const { facts } = await this.load(projectId);
    return facts.filter((fact) => fact.request && canSee(fact, profileId)).map(({ id, key, kind, text, expiresAt, request }) => ({ id, key, kind, text, expiresAt, request }));
  }

  // requestedAt: the request the person read. A newer one is never approved in its place.
  async decide(projectId, id, isApproved, caller, requestedAt) {
    if (!caller.isPerson) refuse("memory-person-only", "Only a person signed in to Noyau can answer this request.", 403);
    return this.update(projectId, (data) => {
      const fact = this.find(data, id, caller.profileId);
      const request = fact.request;
      if (!request || request.at !== requestedAt) refuse("memory-request-changed", "This request changed or was already answered.", 409);
      delete fact.request;
      const at = new Date(this.now()).toISOString();
      if (!isApproved) return { decided: "denied", request, fact };
      if (request.action === "archive") { this.archiveIn(data, fact, "lifted", at); return { decided: "approved", request, fact }; }
      const next = {
        ...withoutDoubt(fact), id: newId(), kind: request.kind, text: request.text, expiresAt: request.expiresAt, supersedes: fact.id, createdAt: at, verifiedAt: at,
        source: { agentId: request.by.agentId, agent: request.by.name, profileId: fact.source.profileId, ...request.evidence, approvedBy: caller.profileId },
      };
      this.archiveIn(data, fact, "replaced", at, next.id);
      data.facts.push(next);
      return { decided: "approved", request, fact: next };
    });
  }

  async search(projectId, query, profileId) {
    const { archived } = await this.load(projectId);
    const active = await this.list(projectId, profileId);
    return searchByWords(query, [...active, ...archived.filter((fact) => canSee(fact, profileId)).map((fact) => ({ ...fact, status: "archived" }))], (fact) => `${fact.key} ${fact.text}`);
  }

  async get(projectId, id, profileId) {
    const { archived } = await this.load(projectId);
    return (await this.list(projectId, profileId)).find((fact) => fact.id === id) || archived.map((fact) => ({ ...fact, status: "archived" })).findLast((fact) => fact.id === id && canSee(fact, profileId)) || null;
  }
}

const day = (value) => String(value || "").slice(0, 10);
export const doubtText = ({ kind, name }) => (kind === "file" ? `${name} no longer exists` : `${name} has been merged since`);
export const factLine = (fact) => `- [${fact.key}] ${fact.text} (${fact.kind}, ${day(fact.verifiedAt)}${fact.expiresAt ? `, until ${day(fact.expiresAt)}` : ""})${fact.doubt ? ` [out of date: ${fact.doubt.reasons.slice(0, DOUBTS_SHOWN).map(doubtText).join(", ")}${fact.kind === "constraint" ? "; the rule still applies" : ""}]` : ""}`;
// What an agent may read as true: an unproven or outdated constraint still binds, and an outdated fact says what is wrong with it.
export const isUsable = (fact) => ["current", "outdated"].includes(fact.status) || (fact.kind === "constraint" && fact.status === "unproven");

/** Facts in the order they deserve a place in a prompt: pinned ones, constraints, current states, then what is closest to the work under way. */
export function rankFacts(facts, topic = "") {
  const score = new Map(searchByWords(topic, facts, (fact) => `${fact.key} ${fact.text}`).map(({ item, score: value }) => [item.id, value]));
  const rank = (fact) => (fact.isPinned ? 0 : fact.kind === "constraint" ? 1 : fact.kind === "state" ? 2 : 3);
  return [...facts].sort((a, b) => rank(a) - rank(b) || (score.get(b.id) || 0) - (score.get(a.id) || 0) || b.verifiedAt.localeCompare(a.verifiedAt));
}
