// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";

// Feature list of a mission (tracking board): what is built, with the proof that it works.
export const FEATURE_STATUSES = ["planned", "inProgress", "done", "blocked"];
const STATUS_ALIASES = {
  planned: "planned", todo: "planned", plan: "planned", prevu: "planned",
  inprogress: "inProgress", doing: "inProgress", wip: "inProgress", progress: "inProgress", encours: "inProgress",
  done: "done", fait: "done", passing: "done", pass: "done",
  blocked: "blocked", bloque: "blocked", failing: "blocked", fail: "blocked",
};
export const MAX_FEATURES = 100;
const COMMIT = /^[0-9a-f]{7,40}$/i;

const text = (value, limit) => (typeof value === "string" || typeof value === "number" ? String(value).replace(/\s+/g, " ").trim().slice(0, limit) : "");

export function featureStatus(value) {
  const key = String(value || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");
  return STATUS_ALIASES[key] || null;
}

function cleanProof(value = {}, previous = {}) {
  const proof = { ...previous };
  for (const key of ["test", "capture"]) {
    if (value[key] === undefined) continue;
    const next = text(value[key], 300);
    if (next) proof[key] = next; else delete proof[key];
  }
  if (value.commit !== undefined) {
    const commit = text(value.commit, 40);
    if (commit && !COMMIT.test(commit)) throw new Error("Commit proof: a git hash (7 to 40 hex characters).");
    if (commit) proof.commit = commit.toLowerCase(); else delete proof.commit;
  }
  return proof;
}

export function normalizeFeatures(list) {
  return (Array.isArray(list) ? list : [])
    .filter((feature) => feature?.id && feature?.title && FEATURE_STATUSES.includes(feature.status))
    .slice(0, MAX_FEATURES);
}

function findFeature(features, ref) {
  const key = String(ref || "").replace(/^#/, "").trim().toLowerCase();
  if (!key) return null;
  return features.find((feature) => feature.id === key)
    || features.find((feature) => feature.title.toLowerCase() === key)
    || null;
}

// Creates the feature when no id or exact title matches. "done" needs a proof: no victory without evidence.
export function upsertFeature(features, ref, value = {}, { now = new Date().toISOString() } = {}) {
  const list = normalizeFeatures(features);
  const previous = findFeature(list, ref);
  const status = value.status !== undefined ? featureStatus(value.status) : previous?.status || "planned";
  if (!status) throw new Error(`Unknown status "${value.status}" (${FEATURE_STATUSES.join(", ")}).`);
  const title = value.title !== undefined ? text(value.title, 160) : previous?.title || text(ref, 160);
  if (!title) throw new Error("Feature title required.");
  const proof = cleanProof(value, previous?.proof);
  if (status === "done" && !Object.keys(proof).length) throw new Error("A done feature needs a proof: --test, --commit or --capture.");
  if (!previous && list.length >= MAX_FEATURES) throw new Error(`Maximum ${MAX_FEATURES} features per mission.`);
  const feature = {
    id: previous?.id || crypto.randomBytes(3).toString("hex"),
    title,
    status,
    proof,
    note: value.note !== undefined ? text(value.note, 300) : previous?.note || "",
    createdAt: previous?.createdAt || now,
    updatedAt: now,
  };
  const next = previous ? list.map((entry) => (entry === previous ? feature : entry)) : [...list, feature];
  return { features: next, feature, created: !previous };
}

export function removeFeature(features, ref) {
  const list = normalizeFeatures(features);
  const feature = findFeature(list, ref);
  if (!feature) throw new Error(`Feature "${ref}" not found.`);
  return { features: list.filter((entry) => entry !== feature), feature };
}

export function progressCounts(features) {
  const counts = Object.fromEntries(FEATURE_STATUSES.map((status) => [status, 0]));
  for (const feature of normalizeFeatures(features)) counts[feature.status] += 1;
  return { ...counts, total: Object.values(counts).reduce((sum, count) => sum + count, 0) };
}

function proofText(proof = {}) {
  return [proof.test && `test ${proof.test}`, proof.commit && `commit ${proof.commit.slice(0, 10)}`, proof.capture && `capture ${proof.capture}`].filter(Boolean).join(", ");
}

// Plain text for an agent's context and the CLI: one line per feature, the proof next to it.
export function renderProgress(boards, { limit = 4000 } = {}) {
  const sections = [];
  for (const board of boards) {
    const features = normalizeFeatures(board.features);
    if (!features.length && !board.spec) continue;
    const counts = progressCounts(features);
    const lines = features.map((feature) => {
      const proof = proofText(feature.proof);
      return `- [${feature.status}] ${feature.title} (#${feature.id})${proof ? ` · ${proof}` : ""}${feature.note ? ` · ${feature.note}` : ""}`;
    });
    const spec = board.spec ? [`Spec version ${board.spec.version}: ${board.spec.status}${board.spec.status === "rejected" && board.spec.note ? ` (${board.spec.note})` : ""}`] : [];
    sections.push([`### ${board.title} (board ${board.id}) · ${counts.done}/${counts.total} done`, ...spec, ...lines].join("\n"));
  }
  const output = sections.join("\n\n");
  return output.length > limit ? `${output.slice(0, limit)}\n[…]` : output;
}
