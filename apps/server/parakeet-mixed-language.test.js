// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

// A French sentence with English words, generated with a synthetic voice (fixtures/dictation-fr-en.pcm, 16 kHz mono s16):
// "Peux-tu ouvrir le pull request et ajouter un feedback sur le workflow de la team ?"
// Needs the installed Parakeet model: NOYAU_VOICE_DIR points at it, the test is skipped where it is not installed.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const voiceDir = process.env.NOYAU_VOICE_DIR || "";
const model = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8";
const installed = voiceDir && await fs.access(path.join(voiceDir, model, "tokens.txt")).then(() => true, () => false);

function frame(kind, turn, payload = Buffer.alloc(0)) {
  const header = Buffer.alloc(9);
  header.write(kind, 0, "latin1");
  header.writeUInt32LE(turn, 1);
  header.writeUInt32LE(payload.length, 5);
  return Buffer.concat([header, payload]);
}

test("Parakeet keeps a French sentence French and its English words as spoken", { skip: !installed, timeout: 120_000 }, async () => {
  const audio = await fs.readFile(path.join(root, "apps", "server", "fixtures", "dictation-fr-en.pcm"));
  const child = spawn(process.env.NOYAU_VOICE_PYTHON || "python3", [path.join(root, "scripts", "voice-parakeet.py")], {
    stdio: ["pipe", "pipe", "ignore"],
    env: { ...process.env, NOYAU_VOICE_DIR: voiceDir, NOYAU_VOICE_MODEL: model },
  });
  const heard = [];
  const done = new Promise((resolve) => {
    let buffer = "";
    child.stdout.on("data", (chunk) => {
      const lines = (buffer + chunk).split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.type === "ready") {
          for (let at = 0; at < audio.length; at += 3200) child.stdin.write(frame("A", 1, audio.subarray(at, at + 3200)));
          child.stdin.write(frame("F", 1));
        }
        if (event.type === "final") heard.push(event.text);
        if (event.type === "finished") resolve();
      }
    });
  });
  await done;
  child.kill();
  const text = heard.join(" ").toLowerCase();
  // French stays French: the French words are there, the English words are kept, nothing is translated.
  for (const word of ["ouvrir", "ajouter", "feedback", "workflow", "team"]) assert.ok(text.includes(word), `"${word}" in: ${text}`);
  assert.doesNotMatch(text, /\b(open|add|the|please|can you)\b/);
});
