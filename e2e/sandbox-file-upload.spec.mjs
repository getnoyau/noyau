// SPDX-License-Identifier: AGPL-3.0-only
// A sandboxed agent (non-admin account) sees an empty .data: noyau-file.mjs must go through the API with its agent token.
import { test, expect } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startIsolatedNoyau, TOKEN } from "./isolated-noyau.mjs";
import { agentToken } from "../server/agent-tokens.js";

const run = promisify(execFile);
// A short master key (the isolated one) no longer signs agent tokens: the server keeps a separate key in .data/signing-key.
const signingKey = async () => (await fs.readFile(path.join(noyau.directory, "signing-key"), "utf8").catch(() => TOKEN)).trim();
let noyau;
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.beforeAll(async () => { test.setTimeout(120_000); noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

test("dépôt de fichier depuis le bac à sable : put, list, get, delete par l'API", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(context);
  const project = await noyau.api(context, "POST", "/api/projects", { name: "Acme", cwd: noyau.directory });
  const projectId = project.project?.id || project.id;
  const sessionId = await noyau.createSession(context, "Post-image", projectId);
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-sandbox-files-"));
  try {
    const emptyData = path.join(work, "data");
    await fs.mkdir(emptyData);
    await fs.writeFile(path.join(work, "planche-1.png"), Buffer.from("png-bytes"));
    const { NOYAU_PROJECT_ID: _p, ...inherited } = process.env;
    const env = { ...inherited, NOYAU_DATA_DIR: emptyData, NOYAU_API_URL: noyau.url, NOYAU_SESSION_ID: sessionId, NOYAU_AGENT_TOKEN: agentToken(await signingKey(), sessionId) };
    const cli = async (...args) => JSON.parse((await run("node", [path.resolve("scripts/noyau-file.mjs"), ...args], { cwd: work, env })).stdout);

    expect(await cli("put", "planche-1.png", "acme", "--dossier=Planches")).toMatchObject({ success: true, projectId, filename: "planche-1.png", folder: "Planches" });
    expect(await cli("put", "planche-1.png", "planche-copie.png")).toMatchObject({ success: true, projectId, filename: "planche-copie.png" });
    const listing = await cli("list", "Acme");
    expect(listing.files.map((file) => file.name).sort()).toEqual(["planche-1.png", "planche-copie.png"]);
    expect(listing.files.find((file) => file.name === "planche-1.png").folder).toBe("Planches");

    await cli("get", "planche-copie.png", path.join(work, "retour.png"), "acme");
    expect(await fs.readFile(path.join(work, "retour.png"), "utf8")).toBe("png-bytes");
    await cli("delete", "planche-copie.png", "acme");
    expect((await cli("list", "acme")).files.map((file) => file.name)).toEqual(["planche-1.png"]);

    const failure = await run("node", [path.resolve("scripts/noyau-file.mjs"), "list", "inconnu"], { cwd: work, env }).catch((error) => error);
    expect(failure.stderr).toContain("Acme");
    // The upload shows as an attachment of the agent's reply.
    const deliveries = await fs.readFile(path.join(noyau.directory, "file-deliveries", `${sessionId}.jsonl`), "utf8").catch(() => "");
    expect(deliveries).toContain("planche-1.png");
  } finally {
    await fs.rm(work, { recursive: true, force: true });
    await context.close();
  }
});
