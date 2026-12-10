#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Brand account playbooks, agent side: the plan from the founder's form, the images, a handle check and the assisted sign-up.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { accountPlan, signupActions } from "../packages/shared/social-account.js";
import { client } from "./noyau-playbook.mjs";

const USAGE = `Usage:
  node scripts/noyau-social.mjs plan <run>                    Account plan: handles, bio, sizes, vault entry name
  node scripts/noyau-social.mjs assets <run> [--root <dir>]   Avatar and banner PNGs in <project>/.noyau/social/<network>
  node scripts/noyau-social.mjs check-handle <network> <handle>  free | taken | unknown (unknown: check in the sign-up form)
  node scripts/noyau-social.mjs signup <run>                  Fill the sign-up in the founder's Chrome (or the browser chosen for the run); captcha, terms and codes go to the founder`;

export async function loadRun(api, runId) {
  if (!runId) throw new Error(USAGE);
  const { runs } = await api(`/api/agent/playbooks?run=${encodeURIComponent(runId)}`);
  const run = runs[0];
  if (!run) throw new Error(`Run ${runId} not found in this agent's project.`);
  const network = run.playbook?.form?.network;
  if (!network || !run.inputs) throw new Error(`Run ${runId} is not a brand account playbook.`);
  return { run, network, plan: { ...accountPlan(network, run.inputs), vaultName: run.credential?.name || accountPlan(network, run.inputs).vaultName } };
}

async function main([command, ...rest]) {
  if (!command || command === "help" || command === "--help") return console.log(USAGE);
  if (command === "check-handle") {
    const { checkHandle } = await import("../apps/server/social-signup.js");
    return console.log(JSON.stringify(await checkHandle(rest[0], String(rest[1] || "").replace(/^@/, ""))));
  }
  const { run, network, plan } = await loadRun(await client(), rest[0]);
  if (command === "plan") return console.log(JSON.stringify({ ...plan, credentialSource: run.credential?.source, actions: signupActions(plan, { generate: run.credential?.source !== "founder" }) }, null, 2));
  if (command === "assets") {
    const { renderAssets } = await import("../apps/server/social-assets.js");
    const flag = rest.indexOf("--root");
    const root = path.resolve(flag >= 0 ? rest[flag + 1] : process.cwd());
    const files = await renderAssets(plan, { projectRoot: root, outDir: path.join(root, ".noyau", "social", network) });
    return console.log(files.map((file) => `${file.kind}: ${path.relative(root, file.file)} (${file.width}x${file.height})`).join("\n"));
  }
  if (command === "signup") {
    const { browserCliDriver, runSignup } = await import("../apps/server/social-signup.js");
    const result = await runSignup(signupActions(plan, { generate: run.credential?.source !== "founder" }), browserCliDriver({ browser: run.browser }), { plan, log: (line) => console.error(line) });
    console.log(JSON.stringify({ ok: result.ok, reason: result.reason || null, pending: result.pending.map((action) => action.field || action.type) }));
    if (!result.ok) process.exitCode = 4;
    return;
  }
  throw new Error(USAGE);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exit(1); });
}
