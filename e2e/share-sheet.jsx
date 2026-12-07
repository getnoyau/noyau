// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import "./theme-fixture.js";
import { ShareHost } from "../apps/web/src/share-host.jsx";
import { ShareSheet } from "../apps/web/src/share-sheet.jsx";
import { EngineLogo } from "../apps/web/src/engine-logo.jsx";
import { normalizeShare } from "../apps/web/src/share-intake.js";

// ?case=files|empty|long|toobig|link|fail
const params = new URLSearchParams(location.search);
const kind = params.get("case") || "files";
// A small landscape as the shared photo, so the thumbnail is visible in screenshots.
const photo = () => new Promise((resolve) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 80, height: 80 }); const g = canvas.getContext("2d");
  const sky = g.createLinearGradient(0, 0, 0, 80); sky.addColorStop(0, "#4aa3df"); sky.addColorStop(1, "#f6d365"); g.fillStyle = sky; g.fillRect(0, 0, 80, 80);
  g.fillStyle = "#2b7a4b"; g.fillRect(0, 56, 80, 24); g.fillStyle = "#fff3b0"; g.beginPath(); g.arc(58, 22, 9, 0, Math.PI * 2); g.fill();
  canvas.toBlob(resolve, "image/png");
});
const raw = {
  files: { id: "s1", files: [
    { id: "f1", name: "photo-plage-ete-2026.png", type: "image/png", size: 245000 },
    { id: "f2", name: "Facture électricité novembre 2026 - fournisseur avec un nom très long.pdf", type: "application/pdf", size: 1830000 },
    { id: "f3", name: "notes.txt", type: "text/plain", size: 900 },
  ] },
  empty: { id: "s2", files: [{ id: "f1", name: "contrat.pdf", type: "application/pdf", size: 52000 }] },
  long: { id: "s3", subject: "Compte rendu de réunion", text: `${"Point important sur la refonte de l'application mobile. ".repeat(220)}https://example.com/compte-rendu` },
  toobig: { id: "s4", files: [{ id: "f1", name: "video-4k.mov", type: "video/quicktime", size: 600 * 1024 * 1024 }, { id: "f2", name: "photo.png", type: "image/png", size: 4000 }] },
  link: { id: "s5", text: "https://getnoyau.com/blog/agents-ia-equipe" },
  fail: { id: "s6", files: [{ id: "f1", name: "photo.png", type: "image/png", size: 4000 }] },
}[kind];
const sessions = kind === "empty" ? [{ id: "ro", name: "Lecture seule", assistant: "claude", canDrive: false }] : [
  { id: "a1", name: "Agent comptabilité", assistant: "claude", projectId: "p1" },
  { id: "a2", name: "Designer de la vitrine avec un nom très long pour tester", assistant: "codex", projectId: "p2" },
  { id: "a3", name: "Assistant courses", assistant: "antigravity", projectId: "p1" },
  { id: "a4", name: "Shell", assistant: "shell" },
];
const projects = [{ id: "p1", name: "Maison" }, { id: "p2", name: "Noyau" }];
window.__sent = null; window.__uploads = [];
const api = async (path, options) => {
  if (kind === "fail") throw Object.assign(new Error("Failed to fetch"), { status: 0, network: true });
  const file = options.body.get("file"); window.__uploads.push({ name: file.name, sessionId: options.body.get("sessionId"), size: file.size });
  await new Promise((resolve) => setTimeout(resolve, 150));
  return { path: `/srv/uploads/${file.name}`, name: file.name };
};
const readFile = async (share, file) => file.type === "image/png" ? photo() : new Blob(["x".repeat(Math.min(file.size || 1, 2000))], { type: file.type });
function Demo() {
  const [state, setState] = useState("open");
  if (state !== "open") return <p id="result">{state}</p>;
  return <ShareSheet share={normalizeShare(raw)} sessions={sessions} projects={projects} recent={{ a3: Date.now() }} api={api} readFile={readFile}
    renderAgentIcon={(session) => <span className="agent-icon engine-brand small"><EngineLogo id={session.assistant} size={16} /></span>}
    onSent={async (id, text) => { window.__sent = { id, text }; setState(`sent:${id}`); }} onCancel={() => setState("cancelled")} onLater={() => setState("later")} />;
}
const root = createRoot(document.getElementById("root"));
if (kind === "host") {
  const cache = await caches.open("share-inbox");
  await cache.put("/share-inbox/s7/manifest", new Response(JSON.stringify({
    id: "s7", subject: "Timon - AI…", text: "Article preview",
    url: "https://example.com/article?source=mobile&view=full#details",
  })));
  const working = { ...sessions[0], agentStatus: { state: "working" } };
  const hostApi = async (path, options) => {
    window.__sent = { path, method: options.method, ...JSON.parse(options.body) };
    return { ok: true };
  };
  root.render(<ShareHost sessions={[working]} projects={projects} api={hostApi} onOpenAgent={(id) => { window.__opened = id; }} />);
} else {
  root.render(<Demo />);
}
