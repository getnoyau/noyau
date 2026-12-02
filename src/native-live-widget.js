// SPDX-License-Identifier: AGPL-3.0-only
import { Capacitor, registerPlugin } from "@capacitor/core";

const NoyauLiveWidget = registerPlugin("NoyauLiveWidget");

function formatQuotaSummary(quotas = []) {
  const parts = [];
  for (const q of quotas) {
    const first = Array.isArray(q?.windows) ? q.windows.find((w) => Number.isFinite(w?.remainingPercent)) : null;
    if (first && q?.name) parts.push(`${q.name.split(" ")[0]} ${first.remainingPercent}%`);
    if (parts.length >= 2) break;
  }
  return parts.join(" · ");
}

export async function syncNativeLiveWidget({ sessions = [], quotas = [] } = {}) {
  try {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "ios") return;
    const working = sessions.filter((s) => s.agentStatus?.state === "working");
    const waiting = sessions.filter((s) => s.agentStatus?.state === "waiting");
    const top = waiting[0] || working[0] || sessions[0] || null;
    await NoyauLiveWidget.syncState({
      workingCount: working.length,
      waitingCount: waiting.length,
      totalCount: sessions.length,
      topAgentName: top?.name || "",
      topAgentId: top?.id || "",
      topEngine: top?.assistant || "",
      quotaSummary: formatQuotaSummary(quotas),
    });
  } catch {
    // Ignore when Live Activities are unavailable or disabled by the user.
  }
}
