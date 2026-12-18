// Certified skills catalogue (docs/skills-catalogue.md): the rules shared by the index build (scripts/skills-catalog.mjs)
// and the server that installs from it. An entry is pinned to a source commit, every file to its SHA-256, and the
// index is signed with the release key; nothing unsigned, unpinned or with a mismatched hash installs.
import crypto from "node:crypto";
import { RELEASE_SIGNING_KEY, verifySshSignature } from "../runner/protocol.mjs";

export const INDEX_NAMESPACE = "noyau-skills";
export const INDEX_FORMAT = 1;
export const PROJECT_KINDS = ["web-app", "website", "api", "mobile", "scripts", "non-code"];
export const ACCEPTED_LICENSES = ["Apache-2.0", "MIT", "BSD-2-Clause", "BSD-3-Clause", "ISC", "CC-BY-4.0", "CC0-1.0"];
export const MARKER_FILE = ".noyau-certified.json";
export const SOURCE_FILE = "SOURCE.md";
const MAX_INDEX_BYTES = 2 * 1024 * 1024;
const MAX_ENTRY_FILES = 200;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SHA1 = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const REPO = /^(local|[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/;
const SCRIPT_EXTENSIONS = /\.(py|sh|bash|zsh|js|mjs|cjs|ts|rb|pl|ps1|php)$/i;
const BASE64_BLOB = /[A-Za-z0-9+/]{400,}={0,2}/;

const fail = (message) => Object.assign(new Error(message), { statusCode: 422, code: "catalogue-invalid" });

// Static review. "block" keeps an entry out of the index; "note" is listed in its review for people to read.
export const REVIEW_RULES = [
  { id: "pipe-to-shell", level: "block", scripts: false, pattern: /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b/ },
  { id: "wipe-home-or-root", level: "block", scripts: false, pattern: /\brm\s+-[a-z]*r[a-z]*\s+(?:\/|~|\$HOME|\$\{HOME\})(?:\s|\/?\*?$)/m },
  { id: "reads-credentials", level: "block", scripts: true, pattern: /(?:~|\$HOME|homedir\(\)|expanduser\(["']~)[^\n]{0,24}\.(?:ssh|aws|gnupg|netrc|docker\/config)|\bid_(?:rsa|ed25519)\b|\bcredentials\.json\b/ },
  { id: "shell-persistence", level: "block", scripts: true, pattern: />>?\s*(?:~|\$HOME)\/\.(?:bashrc|zshrc|profile|bash_profile)\b|\bcrontab\s+-/ },
  { id: "obfuscated-exec", level: "block", scripts: true, pattern: /base64\s+(?:-d|--decode)[^\n]*\|\s*(?:ba)?sh\b|\beval\s*\(\s*(?:atob|Buffer\.from)\b|\bexec\s*\(\s*(?:base64|codecs)\./ },
  { id: "network", level: "note", scripts: true, pattern: /\b(?:curl|wget)\b|\bfetch\(|\brequests\.(?:get|post|put|delete)\b|\burllib\b|\bhttp\.client\b|\baxios\b|\bsocket\.socket\b/ },
  { id: "runs-commands", level: "note", scripts: true, pattern: /\bsubprocess\b|\bos\.system\b|\bchild_process\b|\bexecSync\b|\bspawn\(|\beval\(/ },
  { id: "installs-packages", level: "note", scripts: true, pattern: /\b(?:pip3?|npm|pnpm|yarn)\s+(?:install|add)\b/ },
];

export function isScript(filePath, text = "") {
  return SCRIPT_EXTENSIONS.test(filePath) || text.startsWith("#!");
}

/** Findings of one file: [{ rule, level, line }]. Instructions in Markdown are checked for the dangerous rules only. */
export function reviewFile(filePath, data) {
  const text = Buffer.isBuffer(data) ? data.toString("utf8") : String(data ?? "");
  const script = isScript(filePath, text);
  const findings = [];
  for (const rule of REVIEW_RULES) {
    if (rule.scripts && !script) continue;
    const match = rule.pattern.exec(text);
    if (match) findings.push({ rule: rule.id, level: rule.level, line: text.slice(0, match.index).split("\n").length });
  }
  if (script && BASE64_BLOB.test(text)) findings.push({ rule: "encoded-blob", level: "block", line: text.slice(0, text.search(BASE64_BLOB)).split("\n").length });
  return findings;
}

export const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

/** One hash over the whole entry: its files' paths and hashes, in path order. */
export function contentHash(files) {
  const lines = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((file) => `${file.path}\0${file.sha256}\n`);
  return sha256(lines.join(""));
}

function cleanPath(value) {
  const text = String(value ?? "");
  if (!text || text.length > 300 || text.startsWith("/") || text.includes("\\") || text.split("/").some((part) => !part || part === "." || part === "..")) throw fail(`Invalid file path in the catalogue: ${text.slice(0, 80)}`);
  return text;
}

function cleanEntry(id, entry) {
  if (!ID.test(id) || !entry || typeof entry !== "object") throw fail(`Invalid catalogue entry ${String(id).slice(0, 64)}.`);
  const source = entry.source || {};
  if (!REPO.test(String(source.repo || "")) || !SHA1.test(String(source.commit || ""))) throw fail(`${id} is not pinned to a source commit.`);
  if (!ACCEPTED_LICENSES.includes(entry.license)) throw fail(`${id} has a license the catalogue does not accept.`);
  const files = Array.isArray(entry.files) ? entry.files : [];
  if (!files.length || files.length > MAX_ENTRY_FILES) throw fail(`${id} has no file list.`);
  const cleanFiles = files.map((file) => {
    if (!SHA256.test(String(file?.sha256 || "")) || !Number.isInteger(file?.bytes) || file.bytes < 0) throw fail(`${id}: a file is not pinned to its hash.`);
    return { path: cleanPath(file.path), from: cleanPath(file.from), sha256: file.sha256, bytes: file.bytes };
  });
  if (!cleanFiles.some((file) => file.path === "SKILL.md")) throw fail(`${id} has no SKILL.md.`);
  if (!cleanFiles.some((file) => /^LICEN[CS]E(\.txt|\.md)?$/i.test(file.path))) throw fail(`${id} has no license file.`);
  if (contentHash(cleanFiles) !== entry.contentHash) throw fail(`${id}: its content hash does not match its files.`);
  if (entry.review?.verdict !== "passed") throw fail(`${id} did not pass the script review.`);
  return {
    id,
    title: String(entry.title || id).slice(0, 80),
    description: String(entry.description || "").slice(0, 400),
    kinds: (Array.isArray(entry.kinds) ? entry.kinds : []).filter((kind) => PROJECT_KINDS.includes(kind)),
    license: entry.license,
    source: { repo: source.repo, commit: source.commit, path: cleanPath(source.path), url: String(source.url || "").slice(0, 300) },
    files: cleanFiles,
    contentHash: entry.contentHash,
    review: { verdict: "passed", scripts: (Array.isArray(entry.review.scripts) ? entry.review.scripts : []).slice(0, MAX_ENTRY_FILES).map((script) => ({ path: String(script.path || ""), notes: (Array.isArray(script.notes) ? script.notes : []).map(String).slice(0, 20) })) },
    engines: entry.engines && typeof entry.engines === "object" ? Object.fromEntries(Object.entries(entry.engines).map(([key, value]) => [key, String(value).slice(0, 200)])) : {},
  };
}

function cleanPacks(packs, skills) {
  const result = {};
  for (const kind of PROJECT_KINDS) {
    const pack = packs?.[kind];
    if (!pack) continue;
    result[kind] = {
      skills: (Array.isArray(pack.skills) ? pack.skills : []).filter((id) => Object.hasOwn(skills, id)),
      preset: String(pack.preset || ""),
      review: String(pack.review || ""),
    };
  }
  return result;
}

/** Parses and checks an index already verified as signed. */
export function parseIndex(bytes) {
  let index;
  try { index = JSON.parse(Buffer.from(bytes).toString("utf8")); }
  catch { throw fail("The skills catalogue index is unreadable."); }
  if (index?.format !== INDEX_FORMAT || !index.skills || typeof index.skills !== "object") throw fail("The skills catalogue index has an unknown format.");
  const skills = {};
  for (const [id, entry] of Object.entries(index.skills)) skills[id] = cleanEntry(id, entry);
  return { format: INDEX_FORMAT, generatedAt: String(index.generatedAt || ""), skills, packs: cleanPacks(index.packs, skills) };
}

/** Verifies the detached SSH signature over the exact index bytes, then parses it. */
export async function verifyIndex(bytes, signature, { publicKey = RELEASE_SIGNING_KEY } = {}) {
  const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes ?? ""), "utf8");
  if (!data.length || data.length > MAX_INDEX_BYTES) throw fail("The skills catalogue index is empty or too large.");
  if (!await verifySshSignature({ message: data, signature: String(signature ?? ""), publicKey, namespace: INDEX_NAMESPACE })) throw fail("The skills catalogue signature is invalid.");
  return parseIndex(data);
}

/** The note kept next to an installed skill: where it comes from and under which license. */
export function sourceNote(entry) {
  const where = entry.source.repo === "local" ? "the Noyau certified catalogue" : `https://github.com/${entry.source.repo}/tree/${entry.source.commit}/${entry.source.path}`;
  return [
    `# Source of ${entry.id}`,
    "",
    `Installed from the Noyau certified skills catalogue. Copied from ${where}`,
    `(commit ${entry.source.commit}, content ${entry.contentHash.slice(0, 16)}).`,
    "",
    `License: ${entry.license}. The license file in this folder must stay with the skill.`,
    "If you change these files, say so in them: several licenses ask modified files to carry a notice of the change.",
    "",
  ].join("\n");
}
