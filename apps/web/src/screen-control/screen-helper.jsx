// SPDX-License-Identifier: AGPL-3.0-only
// macOS only: the small application that holds Screen Recording and Accessibility, installed, allowed and removed from here.
import React, { useCallback, useEffect, useState } from "react";
import { tr } from "../i18n.js";

const BASE = "/api/screen-control/helper";
const LIVE_MS = 3000;
const GRANTS = [["screen", "screenControl.grantScreen"], ["accessibility", "screenControl.grantAccessibility"], ["input", "screenControl.grantInput"]];

// The one sentence that says where the owner stands.
export function helperState(helper) {
  if (!helper.installed) return "screenControl.helperMissing";
  if (helper.problem === "refused") return "screenControl.helperRefused";
  if (helper.problem) return "screenControl.helperSilent";
  const { permissions } = helper;
  if (!permissions.screen || !permissions.accessibility) return helper.lostAfterUpdate ? "screenControl.helperLost" : "screenControl.helperAllow";
  return permissions.input ? "screenControl.helperReady" : "screenControl.helperNoInput";
}

// onChange: the helper was installed or removed, so what the computer offers changed.
export function ScreenHelper({ api, onChange = () => {} }) {
  const [helper, setHelper] = useState(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(() => api(BASE).then(setHelper), [api]);
  useEffect(() => { load().catch(() => {}); }, [load]);
  const permissions = helper?.installed && !helper.problem ? helper.permissions : null;
  const isMissing = Boolean(permissions) && GRANTS.some(([grant]) => !permissions[grant]);
  // The owner switches them on in System Settings: the card follows while it is on screen.
  useEffect(() => {
    if (!isMissing || isBusy) return undefined;
    let timer;
    let isGone = false;
    const next = () => {
      timer = setTimeout(async () => {
        if (document.visibilityState === "visible") await load().catch(() => {});
        if (!isGone) next();
      }, LIVE_MS);
    };
    next();
    return () => { isGone = true; clearTimeout(timer); };
  }, [isMissing, isBusy, load]);

  async function run(path, method, body) {
    setIsBusy(true);
    setError("");
    try {
      await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
      await load();
      onChange();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setIsBusy(false);
    }
  }

  if (!helper) return null;
  const { installed, outdated } = helper;
  return (
    <span className="screen-helper" data-testid="screen-helper">
      <small role="status">{tr(helperState(helper))}</small>
      {outdated && <small>{tr("screenControl.helperOutdated")}</small>}
      {permissions && (
        <ul className="screen-helper-grants">
          {GRANTS.map(([grant, name]) => (
            <li key={grant} data-grant={grant}>
              <small>{tr(name)}</small>
              <small className={permissions[grant] ? "is-allowed" : "is-missing"}>{tr(permissions[grant] ? "screenControl.grantAllowed" : "screenControl.grantMissing")}</small>
              {!permissions[grant] && <button type="button" className="ghost" disabled={isBusy} aria-label={`${tr("screenControl.grantOpen")}: ${tr(name)}`} onClick={() => run(`${BASE}/permissions`, "POST", { grant })}>{tr("screenControl.grantOpen")}</button>}
            </li>
          ))}
        </ul>
      )}
      {isMissing && <small>{tr("screenControl.helperDrag")}</small>}
      <small>{tr("screenControl.helperCaptureDialog")}</small>
      {error && <small className="error-text" role="alert">{error}</small>}
      <span className="screen-helper-actions">
        {(!installed || outdated) && <button type="button" className="ghost" disabled={isBusy} onClick={() => run(BASE, "POST")}>{tr(installed ? "screenControl.helperUpdate" : "screenControl.helperInstall")}</button>}
        {isMissing && <button type="button" className="ghost" disabled={isBusy} onClick={() => run(`${BASE}/reveal`, "POST")}>{tr("screenControl.helperReveal")}</button>}
        {installed && <button type="button" className="ghost" disabled={isBusy} onClick={() => run(BASE, "GET")}>{tr("screenControl.helperCheck")}</button>}
        {installed && <button type="button" className="ghost danger" disabled={isBusy} onClick={() => run(BASE, "DELETE")}>{tr("screenControl.helperRemove")}</button>}
      </span>
    </span>
  );
}
