// SPDX-License-Identifier: AGPL-3.0-only
const HOUR_MS = 3_600_000;

/** Archived agents of the demo. @param {number} now */
export function demoArchives(now) {
  const archive = (id, name, assistant, projectId, hours, description, extra = {}) => ({
    id: `demo-archive-${id}`, name, assistant, projectId, description, cwd: projectId ? `~/code/${projectId}` : "~", reason: "closed", hasConversation: true,
    createdAt: new Date(now - (hours + 30) * HOUR_MS).toISOString(), archivedAt: new Date(now - hours * HOUR_MS).toISOString(), ...extra,
  });
  return [
    archive("calendar", "Calendar tests", "codex", "atlas", 2, "Covers the booking calendar: time zones, full days and cancelled slots.", { closedBy: "Checkout" }),
    archive("pricing", "Pricing page review", "claude", "orbit", 5, "Compares the three plans and checks every figure.", { reason: "inactive", inactiveDays: 1 }),
    archive("offline", "Offline bookings", "claude", "atlas", 51, "Keeps a booking on the phone until the network is back."),
    archive("import", "Import benchmark", "codex", "helix", 74, "Measures the import of one million lines.", { reason: "inactive", inactiveDays: 3 }),
    archive("newsletter", "October newsletter", "antigravity", "lumen", 120, "First draft and two subject lines.", { hasConversation: false }),
    archive("dns", "DNS move", "claude", null, 260, "Moves the domain without any downtime."),
    archive("icons", "Icon set", "claude", "orbit", 400, "Twenty icons on the same grid.", { reason: "inactive", inactiveDays: 7 }),
  ];
}
