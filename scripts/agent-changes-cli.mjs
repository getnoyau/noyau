// SPDX-License-Identifier: AGPL-3.0-only
// Options of `noyau-agent.mjs changes comments`, `changes playbook`, `changes browser` and `changes social`. The server checks every value again: this only reads the command line.
const PER_NETWORK = {
  "--on": ["isOn", true], "--off": ["isOn", false], "--own-on": ["ownAnswersOn", true], "--own-off": ["ownAnswersOn", false],
};
const WITH_VALUE = { "--mode": "mode", "--own-mode": "ownMode", "--account": "account", "--daily-max": "dailyMax", "--own-daily-max": "ownDailyMax" };
const IS_NUMBER = new Set(["dailyMax", "ownDailyMax"]);

export function readCommentChange(args, usage) {
  const networks = [];
  let topics;
  let isWaiting = true;
  for (let index = 0; index < args.length; index += 1) {
    const name = args[index];
    const current = networks.at(-1);
    const value = () => {
      index += 1;
      if (args[index] === undefined || args[index].startsWith("--")) throw new Error(usage);
      return args[index];
    };
    if (name === "--no-wait") isWaiting = false;
    else if (name === "--topics") topics = value().split(",").map((topic) => topic.trim()).filter(Boolean);
    else if (name === "--network") networks.push({ network: value().toLowerCase() });
    else if (current && Object.hasOwn(PER_NETWORK, name)) current[PER_NETWORK[name][0]] = PER_NETWORK[name][1];
    else if (current && Object.hasOwn(WITH_VALUE, name)) {
      const field = WITH_VALUE[name];
      const text = value();
      current[field] = IS_NUMBER.has(field) ? Number(text) : text;
    } else throw new Error(usage);
  }
  if (!networks.length && !topics) throw new Error(usage);
  return { change: { ...(networks.length ? { networks } : {}), ...(topics ? { topics } : {}) }, isWaiting };
}

export function readPlaybookChange([playbook, ...args], usage) {
  const settings = {};
  let isWaiting = true;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--no-wait") { isWaiting = false; continue; }
    const [, name, value] = args[index] === "--set" ? args[index += 1]?.match(/^([^=]+)=(.+)$/) || [] : [];
    if (!name) throw new Error(usage);
    settings[name] = value;
  }
  if (!playbook || playbook.startsWith("--")) throw new Error(usage);
  return { change: { playbook, settings }, isWaiting };
}

// Nothing to choose.
export function readBrowserChange(args, usage) {
  if (args.some((name) => name !== "--no-wait")) throw new Error(usage);
  return { change: {}, isWaiting: !args.length };
}

// The first ":" separates: a handle may hold others.
export function readSocialChange(args, usage) {
  const change = {};
  let isWaiting = true;
  let field = null;
  for (const arg of args) {
    if (arg === "--no-wait") { isWaiting = false; field = null; continue; }
    if (arg === "--add" || arg === "--remove") { field = arg.slice(2); continue; }
    const at = arg.indexOf(":");
    if (!field || at < 1 || at === arg.length - 1) throw new Error(usage);
    (change[field] ||= []).push({ network: arg.slice(0, at).toLowerCase(), handle: arg.slice(at + 1) });
  }
  if (!change.add && !change.remove) throw new Error(usage);
  return { change, isWaiting };
}
