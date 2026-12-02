// SPDX-License-Identifier: AGPL-3.0-only
// Reprise automatique d'un envoi que le fil n'a pas vu : réponse « unstick-result » sur un vrai terminal, sans doublon.
import test from "node:test";
import assert from "node:assert/strict";
import WebSocket from "ws";
import { hasTmux, startServer } from "./test-support/real-server.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("unstick-auto : renvoi d'un texte jamais tapé, puis refus d'un second envoi immédiat", { skip: !hasTmux && "tmux absent" }, async (t) => {
  const { port, master, alex } = await startServer(t);
  const session = await alex("POST", "/api/sessions", { json: { assistant: "shell", name: "Reprise" } });
  assert.equal(session.status, 201);
  await sleep(800);
  const socket = new WebSocket(`wss://127.0.0.1:${port}/ws/terminal/${session.data.session.id}`, { rejectUnauthorized: false, headers: { authorization: `Bearer ${master}`, origin: `https://127.0.0.1:${port}` } });
  t.after(() => socket.close());
  const results = [];
  let screen = "";
  socket.on("message", (raw) => {
    const text = raw.toString();
    try { const message = JSON.parse(text); if (message.type === "unstick-result") results.push(message); else if (typeof message.data === "string") screen += message.data; } catch { screen += text; }
  });
  await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
  const waitResult = async (count) => { for (let tries = 0; tries < 60 && results.length < count; tries += 1) await sleep(100); return results[count - 1]; };
  socket.send(JSON.stringify({ type: "unstick-auto", data: "echo reprise-$((40+2))", submitId: "pending-a" }));
  assert.deepEqual(await waitResult(1), { type: "unstick-result", submitId: "pending-a", outcome: "resend" });
  // Même texte aussitôt : il vient d'être tapé, la reprise ne le retape pas.
  socket.send(JSON.stringify({ type: "unstick-auto", data: "echo reprise-$((40+2))", submitId: "pending-a" }));
  assert.notEqual((await waitResult(2)).outcome, "resend");
  // Le shell du test peut ouvrir l'assistant de configuration zsh : on vérifie la frappe, pas l'exécution.
  for (let tries = 0; tries < 40 && !screen.includes("echo reprise"); tries += 1) await sleep(100);
  await sleep(1500);
  assert.equal(screen.split("echo reprise-$((40+2))").length - 1, 1, `texte tapé une seule fois : ${JSON.stringify(screen.slice(-300))}`);
});
