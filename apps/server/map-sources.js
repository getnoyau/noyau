// SPDX-License-Identifier: AGPL-3.0-only
// Read-only sources of the project map: systemd units, crontabs, module manifests' "map" key and status actions.
import crypto from "node:crypto";
import path from "node:path";

export const SCRIPT_FILE = /\.(m?js|cjs|ts|py|sh|php|rb)$/i;
export const ZONES = ["agents", "diffusion", "prod", "infra", "external"];

// Sensitive values masked before anything is shown (chat, journal errors).
const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, "•••"],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, "•••"],
  [/\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, "•••"],
  [/\b(ghp|gho|ghs|github_pat|xox[abpr]|glpat)[-_A-Za-z0-9]{12,}/g, "•••"],
  [/\b(AKIA|ASIA)[A-Z0-9]{12,}/g, "•••"],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, "•••"],
  [/\bya29\.[0-9A-Za-z_-]{20,}/g, "•••"],
  [/\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/g, "•••"],
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi, "$1 •••"],
  [/\b([\w.-]*(token|secret|password|passwd|pwd|api[_-]?key|apikey|private[_-]?key|access[_-]?key|auth|cookie|session[_-]?id|credential)s?)(["']?\s*[:=]\s*["']?)[^\s"',;&]{4,}/gi, "$1$3•••"],
  [/\b(https?:\/\/)[^\s/:@]+:[^\s/@]+@/gi, "$1•••@"],
  [/\b[A-Fa-f0-9]{40,}\b/g, "•••"],
  [/\b[A-Za-z0-9+/_-]{48,}={0,2}(?=\s|$|["'),.;])/g, "•••"],
];

// systemctl show: blocks separated by an empty line; TimersCalendar repeats once per OnCalendar.
export function parseUnitShow(output) {
  const units = [];
  let current = {};
  const flush = () => {
    if (current.Id) units.push(current);
    current = {};
  };
  for (const line of String(output).split("\n")) {
    if (!line) {
      flush();
      continue;
    }
    const separator = line.indexOf("=");
    if (separator <= 0) continue;
    const key = line.slice(0, separator);
    const value = line.slice(separator + 1);
    if (key === "TimersCalendar") (current.calendars ||= []).push(value.match(/OnCalendar=([^;]+)/)?.[1]?.trim());
    if (key === "EnvironmentFiles") (current.envFiles ||= []).push(value.replace(/\s*\(ignore_errors=\w+\)\s*$/, "").trim());
    current[key] = value;
  }
  flush();
  return units.map((unit) => ({ ...unit, calendars: (unit.calendars || []).filter(Boolean), envFiles: (unit.envFiles || []).filter(Boolean) }));
}

export function redact(value) {
  let text = String(value || "");
  for (const [pattern, replacement] of SECRET_PATTERNS) text = text.replace(pattern, replacement);
  return text;
}

export function clip(value, max) {
  const text = String(value || "").trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export function slug(value) {
  return String(value || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
}

export function hash(value) {
  return crypto.createHash("sha1").update(String(value)).digest("hex").slice(0, 10);
}

export function execArgv(execStart) {
  const match = String(execStart || "").match(/argv\[\]=([^;]*)/);
  return match ? match[1].trim().split(/\s+/).filter(Boolean) : [];
}

// Only the script name is exposed, never the command line (arguments may be sensitive).
export function scriptName(argv) {
  const file = argv.slice(0, 8).find((token) => SCRIPT_FILE.test(token) && !token.includes("="));
  return file ? path.basename(file) : argv[0] ? path.basename(argv[0]) : null;
}

export function topDir(file, workspaceRoot) {
  if (!file || !path.isAbsolute(file)) return null;
  const relative = path.relative(workspaceRoot, path.resolve(file));
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return relative.split(path.sep)[0];
}

export function unitStatus(unit, triggered = null) {
  const active = unit.ActiveState;
  if (active === "failed") return "err";
  if (unit.Id?.endsWith(".timer")) {
    if (active !== "active") return "stop";
    if (triggered?.ActiveState === "failed") return "err";
    if (triggered?.ActiveState === "activating" || triggered?.SubState === "running") return "run";
    return "ok";
  }
  if (active === "activating" || active === "reloading" || active === "deactivating") return "run";
  if (active === "active") return "ok";
  if (unit.Result && unit.Result !== "success") return "err";
  return unit.triggeredBy ? "ok" : "stop";
}

export function systemdTime(value) {
  if (!value || value === "n/a" || value === "0") return null;
  const unix = String(value).match(/^@(\d+)$/);
  if (unix) return Number(unix[1]) ? new Date(Number(unix[1]) * 1000).toISOString() : null;
  const parsed = Date.parse(String(value).replace(/^\w{3} /, "").replace(/ ([A-Z]{3,4})$/, ""));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function parseCrontab(text) {
  return String(text || "").split("\n").flatMap((raw) => {
    const line = raw.trim();
    if (!line || line.startsWith("#") || /^[A-Z_][A-Z0-9_]*=/.test(line)) return [];
    const special = line.match(/^(@\w+)\s+(.+)$/);
    const fields = special ? [special[1], special[2]] : (() => {
      const parts = line.split(/\s+/);
      return parts.length > 5 ? [parts.slice(0, 5).join(" "), parts.slice(5).join(" ")] : null;
    })();
    if (!fields) return [];
    const [schedule, command] = fields;
    const tokens = command.split(/[\s;&|()]+/).filter(Boolean);
    const paths = tokens.filter((token) => token.startsWith("/") || token.startsWith("~/"));
    const script = tokens.find((token) => SCRIPT_FILE.test(token) && !token.includes("="));
    return [{ id: hash(line), schedule, script: script ? path.basename(script) : null, paths }];
  });
}

// Output of a prod module's "status" action: VPN, services, crons/health. Nothing else is kept.
export function parseProdStatus(output) {
  const text = String(output || "");
  const reachable = !/VPN:\s*DÉCONNECT/i.test(text) && /VPN:\s*CONNECT/i.test(text);
  const keys = {};
  const services = text.match(/^Services:\s*(.+)$/m);
  if (services) {
    for (const part of services[1].split("·")) {
      const [name, state] = part.trim().split(/\s+/);
      if (name) keys[`service:${name}`] = state === "ok" ? "ok" : state === "activating" ? "run" : "err";
    }
  }
  const crons = text.match(/^Crons\/health[^:]*:\s*(.+)$/m);
  if (crons) keys.crons = /^OK\b/i.test(crons[1].trim()) ? "ok" : /absent/i.test(crons[1]) ? "unknown" : "err";
  const maintenance = text.match(/^Maintenance:\s*(ON|OFF)/m)?.[1] || null;
  return { reachable, keys, maintenance };
}

// Declared cost: paid = subscription, usage or commission ($ badge on the map).
export const COSTS = { free: "Free", subscription: "Paid · subscription", usage: "Paid · usage-based", commission: "Commission per transaction", unknown: "Unconfirmed" };
export const PAID = new Set(["subscription", "usage", "commission"]);
export const LIFECYCLES = ["actif", "en pause", "sandbox", "obsolète ?", "non utilisé", "secours"];

function mapRef(ref) {
  const value = String(ref || "").trim();
  if (/^unit:[\w@.-]+\.(service|timer)$/.test(value)) return value;
  if (/^api:[a-z0-9-]{1,40}$/.test(value)) return value;
  if (/^module:[a-z0-9-]{1,60}$/.test(value)) return value;
  if (/^agent:.{1,80}$/.test(value)) return value;
  if (/^[a-z0-9-]{1,60}$/.test(value)) return `local:${value}`;
  return null;
}

function infoFields(config) {
  const list = (value) => (Array.isArray(value) ? value : value ? [value] : []).slice(0, 8).map((item) => clip(item, 120)).filter(Boolean);
  return {
    desc: config?.desc || config?.description ? clip(config.desc || config.description, 420) : null,
    produces: list(config?.produces),
    dependsOn: list(config?.dependsOn),
    owner: config?.owner ? clip(config.owner, 80) : null,
    verify: config?.verify === true,
    usedIn: list(config?.usedIn),
    keys: (Array.isArray(config?.keys) ? config.keys : []).slice(0, 16).map((key) => clip(String(key).replace(/=.*$/, ""), 120)).filter(Boolean),
    cost: COSTS[config?.cost] ? config.cost : null,
    costNote: config?.costNote ? clip(config.costNote, 160) : null,
    quota: config?.quota ? clip(config.quota, 200) : null,
    lifecycle: LIFECYCLES.includes(config?.lifecycle) ? config.lifecycle : null,
    manage: config?.manage ? clip(config.manage, 120) : null,
  };
}


// Optional "map" key of a .noyau/modules/*.json manifest: names and descriptions only.
export function normalizeMapConfig(raw) {
  if (!raw || typeof raw !== "object") return null;
  const zone = ZONES.includes(raw.zone) ? raw.zone : null;
  const units = {};
  for (const [name, config] of Object.entries(raw.units || {}).slice(0, 60)) {
    if (!/^[\w@.-]+\.(service|timer)$/.test(name)) continue;
    units[name] = { role: config?.role === "bot" ? "bot" : null, zone: ZONES.includes(config?.zone) ? config.zone : null, label: config?.label ? clip(config.label, 40) : null, ...infoFields(config) };
  }
  const nodes = (Array.isArray(raw.nodes) ? raw.nodes : []).slice(0, 40).flatMap((node) => {
    if (!/^[a-z0-9-]{1,60}$/.test(node?.id || "")) return [];
    const type = ["cron", "service", "bot", "script", "api"].includes(node.type) ? node.type : "script";
    return [{
      id: node.id, type, label: clip(node.label || node.id, 40), zone: ZONES.includes(node.zone) ? node.zone : null,
      schedule: node.schedule ? clip(node.schedule, 40) : null, host: node.host ? clip(node.host, 40) : null,
      statusKey: /^[\w:.-]{1,40}$/.test(node.statusKey || "") ? node.statusKey : null,
      ...infoFields(node),
    }];
  });
  const links = (Array.isArray(raw.links) ? raw.links : []).slice(0, 120).flatMap((link) => {
    const [from, to, label] = Array.isArray(link) ? link : [link?.from, link?.to, link?.label];
    const source = mapRef(from);
    const target = mapRef(to);
    return source && target ? [{ source, target, label: label ? clip(label, 40) : null }] : [];
  });
  const statusAction = /^[a-z0-9-]{1,60}$/.test(raw.status?.action || "") ? raw.status.action : null;
  const crons = raw.crons && /^[a-z0-9-]{1,60}$/.test(raw.crons.action || "") ? {
    action: raw.crons.action,
    host: raw.crons.host ? clip(raw.crons.host, 40) : null,
    timezone: raw.crons.timezone === "local" ? "local" : "UTC",
    statusKey: /^[\w:.-]{1,40}$/.test(raw.crons.statusKey || "") ? raw.crons.statusKey : null,
    zone: ZONES.includes(raw.crons.zone) ? raw.crons.zone : null,
    defaultKeys: (Array.isArray(raw.crons.defaultKeys) ? raw.crons.defaultKeys : []).slice(0, 6).map((key) => clip(String(key).replace(/=.*$/, ""), 120)),
    entries: Object.fromEntries(Object.entries(raw.crons.entries || {}).slice(0, 80).filter(([id]) => /^[a-z0-9-]{1,60}$/.test(id)).map(([id, config]) => [id, { label: config?.label ? clip(config.label, 40) : null, ...infoFields(config) }])),
  } : null;
  const apis = Object.fromEntries(Object.entries(raw.apis || {}).slice(0, 80).filter(([id]) => /^[a-z0-9-]{1,40}$/.test(id)).map(([id, config]) => [id, { label: config?.label ? clip(config.label, 48) : null, ...infoFields(config) }]));
  return { zone, units, nodes, links, statusAction, crons, apis };
}

function cronEntryId(script, args) {
  const file = path.basename(String(script || "tache"));
  const base = /^main\.\w+$/.test(file) ? path.basename(path.dirname(String(script))) || "main" : file.replace(/\.\w+$/, "");
  const arg = (args || []).find((token) => token && !token.startsWith(">") && !/^\d?>/.test(token) && !token.includes("/"));
  return slug(arg ? `${base}-${arg.replace(/^-+/, "")}` : base) || "tache";
}

export function cronLabel(entry) {
  const file = String(entry.script || "");
  const base = !file ? entry.id : /^main\.\w+$/.test(file) ? entry.id.split("-")[0] : file.replace(/\.\w+$/, "");
  const mode = entry.id.startsWith(slug(base)) ? entry.id.slice(slug(base).length).replace(/^-/, "").replace(/-/g, " ") : "";
  return clip(mode ? `${base} · ${mode}` : base, 40);
}

// Commented "crontab -l" output (one "## user X" section per account): line -> the comment above it.
export function parseCronListing(text) {
  const entries = [];
  const seen = new Map();
  let user = null;
  let comment = [];
  let previous = null;
  for (const raw of String(text || "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const section = line.match(/^##\s*user\s+(\S+)/i);
    if (section) {
      user = section[1];
      comment = [];
      previous = null;
      continue;
    }
    if (line.startsWith("#")) {
      const body = line.replace(/^#+\s?/, "").trim();
      if (/^-{2,}.*-{2,}$/.test(body) || /^m h\s+dom/.test(body)) {
        comment = [];
      } else if (body) comment.push(body);
      previous = null;
      continue;
    }
    if (/^[A-Z_][A-Z0-9_]*=/.test(line)) continue;
    const parsed = parseCrontab(line)[0];
    if (!parsed) continue;
    const command = line.slice(line.indexOf(parsed.schedule) + parsed.schedule.length).trim();
    const tokens = command.split(/\s+/);
    const scriptIndex = tokens.findIndex((token) => SCRIPT_FILE.test(token) && !token.includes("="));
    const script = scriptIndex >= 0 ? tokens[scriptIndex] : null;
    const rest = scriptIndex >= 0 ? tokens.slice(scriptIndex + 1) : [];
    const stop = rest.findIndex((token) => /^(\d?>>?|\||&&|;|2>&1)/.test(token));
    const args = (stop >= 0 ? rest.slice(0, stop) : rest).slice(0, 2);
    // A comment covers the next line and the following ones of the same script (modes of one cron).
    const inherited = !comment.length && previous && previous.script && script && previous.script === path.basename(script) ? previous.comment : null;
    let id = cronEntryId(script || tokens[0], args);
    const count = (seen.get(id) || 0) + 1;
    seen.set(id, count);
    if (count > 1) id = `${id}-${count}`;
    const entry = { id, user, schedule: parsed.schedule, command: clip(redact(command), 600), script: script ? path.basename(script) : null, comment: comment.length ? comment.join(" ") : inherited };
    entries.push(entry);
    previous = entry;
    comment = [];
  }
  return entries;
}
