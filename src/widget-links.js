// SPDX-License-Identifier: AGPL-3.0-only
// noyau:// links opened by the home-screen widgets and the Live Activity.
const ID = /^[A-Za-z0-9._:-]{1,128}$/;
const safeId = (value) => (value && ID.test(value) ? value : "");

export function parseWidgetUrl(url) {
  let target;
  try { target = new URL(String(url || "")); } catch { return null; }
  if (target.protocol !== "noyau:") return null;
  // noyau://agent/ID: the host is the first path segment.
  const parts = [target.hostname, ...target.pathname.split("/")].map((part) => decodeURIComponent(part || "")).filter(Boolean);
  const [kind, id] = parts;
  const session = safeId(target.searchParams.get("session") || "");
  if (kind === "agent" && safeId(id)) return { action: "agent", session: id };
  if (kind === "todo" && safeId(id)) return { action: "todo", todo: id };
  if (kind === "todos") return { action: "todos" };
  if (kind === "new") return { action: "new-agent" };
  if (kind === "message") return { action: "message", session };
  if (kind === "dictate") return { action: "dictate", session };
  if (kind === "quotas") return { action: "quotas" };
  if (kind === "home" || kind === "open") return { action: "home" };
  return null;
}
