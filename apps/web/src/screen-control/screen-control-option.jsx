// SPDX-License-Identifier: AGPL-3.0-only
// Agent settings: lets this agent use the computer's real screen. Off by default, reserved for the computer owner.
import React, { useEffect, useState } from "react";
import { tr } from "../i18n.js";

// The switch applies at once, apart from the form's Save: turning it off must stop a running agent right away.
export function ScreenControlOption({ api, sessionId }) {
  const [status, setStatus] = useState(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  const base = `/api/sessions/${encodeURIComponent(sessionId)}/screen`;
  useEffect(() => {
    let isActive = true;
    // Anyone but the computer owner is refused: the option is simply not theirs to see.
    api(base).then((next) => { if (isActive) setStatus(next); }).catch(() => {});
    return () => { isActive = false; };
  }, [api, base]);

  async function toggle(event) {
    const isEnabled = event.target.checked;
    setIsBusy(true);
    setError("");
    try { setStatus(await api(`${base}/enabled`, { method: "PUT", body: JSON.stringify({ enabled: isEnabled }) })); } catch (failure) { setError(failure.message); } finally { setIsBusy(false); }
  }

  if (typeof status?.enabled !== "boolean") return null;
  const isOffered = status.available || status.enabled;
  return (
    <>
      <label className="checkbox-option" data-testid="screen-control-option">
        <input type="checkbox" checked={status.enabled} disabled={isBusy || !isOffered} onChange={toggle} />
        <span><strong>{tr("screenControl.optionTitle")}</strong><small>{isOffered ? tr("screenControl.optionHint") : status.message}</small></span>
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
    </>
  );
}
