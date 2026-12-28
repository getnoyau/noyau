#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Brand account playbooks, agent side: the plan from the founder's form, the images, a handle check and the assisted sign-up.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { accountPlan, signupActions } from "../packages/shared/social-account.js";
import { client } from "./noyau-playbook.mjs";
import { isMainScript } from "./main-script.mjs";

const USAGE = `Usage:
  node scripts/noyau-social.mjs plan <run>                    Account plan: handles, bio, sizes, vault entry name
  node scripts/noyau-social.mjs assets <run> [--root <dir>]   Avatar and banner PNGs in <project>/.noyau/social/<network>
  node scripts/noyau-social.mjs banner <run> [--variant 1-3] [--seed n] [--tagline "…"] [--accent #hex] [--background #hex] [--root <dir>]
                                                              Generated banner (avatar <run> … for the avatar) in .noyau/social/<network>
  node scripts/noyau-social.mjs spec                         The design brief the generated images follow
  node scripts/noyau-social.mjs check-handle <network> <handle>  free | taken | unknown (unknown: check in the sign-up form)
  node scripts/noyau-social.mjs account <run>                 YouTube: is the page in front signed in with the run's account? match (exit 0),
                                                              other (3), signedOut or unknown (4)
  node scripts/noyau-social.mjs signup <run>                  Fill the sign-up on this computer (or in the browser chosen for the run): answers the cookie banner, ticks the terms; captcha and codes go to the founder`;

// The run's project decides where the images go, whatever folder the agent works in; --root is the explicit exception.
export function projectFolder(run, flag) {
  if (flag) return path.resolve(flag);
  if (run.folder && !run.folder.path) throw new Error(`This project has no folder. The owner chooses it on the run's screen (${run.folder.proposals[0] ? `proposed: ${run.folder.proposals[0]}` : "Playbooks, this run"}); ask them with noyau-playbook ask if it is not said yet.`);
  return path.resolve(run.folder?.path || process.cwd());
}

export async function loadRun(api, runId) {
  if (!runId) throw new Error(USAGE);
  const { runs } = await api(`/api/agent/playbooks?run=${encodeURIComponent(runId)}`);
  const run = runs[0];
  if (!run) throw new Error(`Run ${runId} not found in this agent's project.`);
  const network = run.playbook?.form?.network;
  if (!network || !run.inputs) throw new Error(`Run ${runId} is not a brand account playbook.`);
  return { run, network, plan: { ...accountPlan(network, run.inputs), vaultName: run.credential?.name || accountPlan(network, run.inputs).vaultName } };
}

// locate(source) for the renderer: the file in this folder, else the picked image fetched from Noyau into it.
export function sourceLocator(api, run, plan, root) {
  return async (source) => {
    const { DEFAULT_SOURCE, NOYAU_LOGO, resolveSource } = await import("../apps/server/social-assets.js");
    const local = resolveSource(root, source);
    if (await fs.stat(local).then((stat) => stat.isFile(), () => false)) return local;
    const image = await api(`/api/agent/playbooks/${encodeURIComponent(run.id)}/images/${source === plan.assets.bannerSource ? "banner" : "avatar"}`).catch((error) => { if (source === DEFAULT_SOURCE) return null; throw error; });
    if (!image) return NOYAU_LOGO;
    const file = path.join(root, ".noyau", "social", "source", path.basename(image.name));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, Buffer.from(image.data, "base64"));
    return file;
  };
}

async function main([command, ...rest]) {
  if (!command || command === "help" || command === "--help") return console.log(USAGE);
  if (command === "spec") {
    const { DESIGN_SPEC } = await import("../packages/shared/social-banner.js");
    return console.log(DESIGN_SPEC);
  }
  if (command === "check-handle") {
    const { checkHandle } = await import("../apps/server/social-signup.js");
    return console.log(JSON.stringify(await checkHandle(rest[0], String(rest[1] || "").replace(/^@/, ""))));
  }
  const api = await client();
  const { run, network, plan } = await loadRun(api, rest[0]);
  if (command === "plan") return console.log(JSON.stringify({ ...plan, credentialSource: run.credential?.source, folder: run.folder?.path || null, actions: run.credential?.source === "existing" ? [] : signupActions(plan, { generate: run.credential?.source !== "founder" }) }, null, 2));
  if (command === "assets") {
    const { renderAssets } = await import("../apps/server/social-assets.js");
    const flag = rest.indexOf("--root");
    const root = projectFolder(run, flag >= 0 ? rest[flag + 1] : null);
    const files = await renderAssets(plan, { projectRoot: root, locate: sourceLocator(api, run, plan, root), outDir: path.join(root, ".noyau", "social", network) });
    return console.log(files.map((file) => `${file.kind}: ${path.relative(root, file.file)} (${file.width}x${file.height})`).join("\n"));
  }
  if (command === "banner" || command === "avatar") {
    const { renderOne } = await import("../apps/server/social-assets.js");
    const option = (name) => { const index = rest.indexOf(`--${name}`); return index >= 0 ? rest[index + 1] : undefined; };
    const root = projectFolder(run, option("root"));
    const variant = Math.max(1, Math.min(3, Number(option("variant")) || 1)) - 1;
    const result = await renderOne(plan, { projectRoot: root, locate: sourceLocator(api, run, plan, root), kind: command, variant, seed: Number(option("seed")) || 1, tagline: option("tagline"),
      overrides: { accent: option("accent"), background: option("background") }, outDir: path.join(root, ".noyau", "social", network) });
    console.log(`${command}: ${path.relative(root, result.file)} (${result.width}x${result.height}, variant ${variant + 1}${result.chromium ? "" : ", drawn without Chromium"})`);
    return console.log(`Look at it, then submit it: node ${path.join(path.dirname(fileURLToPath(import.meta.url)), "noyau-playbook.mjs")} review --kind image --file ${path.relative(root, result.file)} --title "${plan.label} ${command}" --run ${run.id} --step ${command === "banner" ? "banner" : "assets"}`);
  }
  if (command === "account") {
    if (network !== "youtube") throw new Error("Only YouTube pages are read for their account.");
    const { browserCliDriver } = await import("../apps/server/social-signup.js");
    const { checkRunAccount } = await import("../apps/server/social-account-check.js");
    const driver = browserCliDriver({ browser: run.browser });
    const isCreated = run.credential?.source === "existing" || run.steps?.some((step) => step.id === "signup" && step.state === "done");
    const found = await checkRunAccount({ email: plan.email, handles: plan.handles, brand: plan.brand, isCreated }, { read: driver.read, click: (control) => driver.click(control.selector), escape: () => driver.press("Escape") });
    console.log(JSON.stringify({ ...found, expected: { email: plan.email, handles: plan.handles } }));
    process.exitCode = { match: 0, other: 3 }[found.state] ?? 4;
    return;
  }
  if (command === "signup") {
    if (run.credential?.source === "existing") throw new Error("This account already exists and is signed in: nothing to sign up, no password to make. Check the account on screen and close the signup step with its URL.");
    const { browserCliDriver, runSignup } = await import("../apps/server/social-signup.js");
    const result = await runSignup(signupActions(plan, { generate: run.credential?.source !== "founder" }), browserCliDriver({ browser: run.browser }), { plan, log: (line) => console.error(line) });
    console.log(JSON.stringify({ ok: result.ok, reason: result.reason || null, pending: result.pending.map((action) => action.field || action.type) }));
    if (!result.ok) process.exitCode = 4;
    return;
  }
  throw new Error(USAGE);
}

if (isMainScript(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exit(1); });
}
