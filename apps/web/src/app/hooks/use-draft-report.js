// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect } from "react";
import { apiOnline } from "../api.js";
import { deviceId } from "../profile.js";

const REPORT_DELAY_MS = 1500;
const RETRY_MS = 60_000;

// Drafts stay on this device; the server only learns which agents hold one, so that it does not archive them.
export function useDraftReport(drafts, profileId) {
  useEffect(() => {
    if (!profileId) return undefined;
    const reportedKey = `noyau:drafts-reported:${profileId}`;
    let reported = null;
    // Nothing held now or at the last report: nothing to tell the server.
    try { if (!localStorage.getItem(reportedKey)) reported = "[]"; } catch { /* optional storage */ }
    let timer;
    let isStopped = false;
    const plan = (delayMs) => { clearTimeout(timer); timer = setTimeout(report, delayMs); };
    async function report() {
      const agents = drafts.heldIds();
      const list = JSON.stringify(agents);
      if (list === reported) return;
      try {
        await apiOnline("/api/agents/drafts", { method: "PUT", body: JSON.stringify({ device: deviceId(), agents }) });
        reported = list;
        try { if (agents.length) localStorage.setItem(reportedKey, "1"); else localStorage.removeItem(reportedKey); } catch { /* optional storage */ }
      } catch {
        if (!isStopped) plan(RETRY_MS);
      }
    }
    plan(REPORT_DELAY_MS);
    const unsubscribe = drafts.subscribe(() => plan(REPORT_DELAY_MS));
    return () => { isStopped = true; clearTimeout(timer); unsubscribe(); };
  }, [drafts, profileId]);
}
