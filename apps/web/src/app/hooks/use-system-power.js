// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from "react";
import { noyauAlert } from "../../dialog-host.jsx";
import { api } from "../api.js";

const POWER_POLL_MS = 20_000;
const ACTIVITY_REPORT_MS = 30_000;
// Clicks on the sleep controls must not wake the server right away.
const POWER_CONTROLS_SELECTOR = ".system-power__toggle, .power-sleeping-banner, .power-wake-btn, .setting-toggle, .ny-switch";

// Server sleep state, and the human activity that keeps the server awake.
export function useSystemPower() {
  const [power, setPower] = useState(null);
  const [isPowerBusy, setIsPowerBusy] = useState(false);
  const syncPower = useCallback(() => api("/api/system/power").then(setPower).catch(() => {}), []);

  useEffect(() => {
    syncPower();
    // Hidden tab or app in background: no polling, one read when it comes back.
    const timer = setInterval(() => { if (!document.hidden) syncPower(); }, POWER_POLL_MS);
    const onVisible = () => { if (!document.hidden) syncPower(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [syncPower]);

  const isSleeping = power?.sleeping;
  useEffect(() => {
    let lastSentAt = 0;
    const reportActivity = (event) => {
      if (isSleeping || event?.target?.closest(POWER_CONTROLS_SELECTOR)) return;
      const now = Date.now();
      if (now - lastSentAt < ACTIVITY_REPORT_MS) return;
      lastSentAt = now;
      api("/api/system/activity", { method: "POST", quiet: true }).catch(() => {});
    };
    window.addEventListener("pointerdown", reportActivity, { passive: true });
    window.addEventListener("keydown", reportActivity, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", reportActivity);
      window.removeEventListener("keydown", reportActivity);
    };
  }, [isSleeping]);

  const togglePower = async () => {
    try {
      setIsPowerBusy(true);
      if (power?.sleeping) await api("/api/system/power/wake", { method: "POST" });
      else await api("/api/system/power/sleep", { method: "POST" });
      await syncPower();
    } catch (error) {
      noyauAlert(error.message);
    } finally {
      setIsPowerBusy(false);
    }
  };

  return { power, isPowerBusy, togglePower };
}
