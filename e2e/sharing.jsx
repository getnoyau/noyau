// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import SharedView from "../apps/web/src/shared-view.jsx";
import ShareDialog from "../apps/web/src/share-dialog.jsx";
import { applyAppearance } from "../apps/web/src/appearance.js";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/theme-castle.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";
import "../apps/web/src/sharing.css";

// Mock data: Alex looks at what Sam opens to him and what he opens to Sam, Kim and everyone.
let withMe = [
  { kind: "project", key: "project-orbit", projectId: "project-orbit", folder: null, label: "Orbit", access: "write", ownerId: "sam", ownerName: "Sam" },
  { kind: "todo-folder", key: "todo:sam/f1", projectId: null, folder: "f1", label: "Courses", access: "write", ownerId: "sam", ownerName: "Sam" },
  { kind: "files-folder", key: "files:project-atlas/Plans", projectId: "project-atlas", folder: "Plans", label: "Atlas / Plans", access: "read", ownerId: "kim", ownerName: "Kim" },
];
let byMe = [
  { kind: "todo-folder", key: "todo:alex/f9", projectId: null, folder: "f9", label: "Voyage", mode: "users", users: [{ id: "sam", access: "write", name: "Sam" }, { id: "kim", access: "read", name: "Kim" }] },
  { kind: "files-folder", key: "files:project-orbit/Maquettes", projectId: "project-orbit", folder: "Maquettes", label: "Orbit / Maquettes", mode: "everyone", users: [{ id: "*", access: "read", name: null }] },
];
window.__calls = [];
async function api(url, options = {}) {
  const method = options.method || "GET";
  const body = options.body ? JSON.parse(options.body) : null;
  window.__calls.push({ url, method, body });
  if (url === "/api/shares" && method === "GET") return { withMe, byMe };
  if (url === "/api/shareable") return { items: [{ kind: "todo-folder", key: "todo:alex/f10", folder: "f10", label: "Idées", sharing: { mode: "private" } }] };
  if (url === "/api/shares" && method === "DELETE") {
    byMe = byMe.map((share) => (share.key === body.key ? { ...share, users: share.users.filter((user) => user.id !== body.userId) } : share)).filter((share) => share.users.length);
    return { withMe, byMe };
  }
  if (url === "/api/shares/leave") {
    withMe = withMe.filter((share) => share.key !== body.key);
    return { withMe, byMe };
  }
  if (url === "/api/profiles") return { profiles: [{ id: "alex", name: "Alex" }, { id: "sam", name: "Sam" }, { id: "kim", name: "Kim" }, { id: "noa", name: "Noa" }, { id: "lou", name: "Lou", disabled: true }] };
  if (url.endsWith("/sharing") && method === "PUT") {
    const share = byMe.find((item) => url.includes(`/folders/${item.folder}/sharing`));
    if (share) { share.mode = body.sharing.mode; share.users = (body.sharing.users || []).map((user) => ({ ...user, name: ({ sam: "Sam", kim: "Kim", alex: "Alex", noa: "Noa" })[user.id] })); }
    return { ok: true };
  }
  return {};
}
const theme = new URLSearchParams(location.search).get("theme") || "noyau";
try { localStorage.setItem("noyau:theme", theme); } catch {}
applyAppearance(theme, {});
window.__opened = [];

function Harness() {
  const [dialog, setDialog] = useState(false);
  return <div className="page">
    <button type="button" id="open-dialog" onClick={() => setDialog(true)}>Partager Voyage</button>
    <SharedView api={api} profileId="alex" onOpenProject={(id) => window.__opened.push(["project", id])} onOpenTodoFolder={(id) => window.__opened.push(["todo", id])}
      renderFiles={(project) => <p className="files-stub">Fichiers de {project.name}</p>} />
    {dialog && <ShareDialog api={api} title="Voyage" kindLabel="Liste Todo et ses sous-dossiers" sharing={{ mode: "users", users: [{ id: "sam", access: "write" }] }} ownerId="alex"
      onSave={(sharing) => api("/api/todos/folders/f9/sharing", { method: "PUT", body: JSON.stringify({ sharing }) })} onClose={() => setDialog(false)} />}
  </div>;
}
createRoot(document.getElementById("root")).render(<Harness />);
