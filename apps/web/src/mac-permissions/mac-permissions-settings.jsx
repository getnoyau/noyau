// SPDX-License-Identifier: AGPL-3.0-only
// Settings > Agents, on a Mac only, for the computer owner: what macOS allows Noyau, one plain line each.
import React, { useCallback, useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { Modal } from "../ui/modal.jsx";
import { tr, trKey } from "../i18n.js";
import "./mac-permissions.css";

const FOLDERS = {
  desktop: { title: trKey("macPermissions.desktop"), use: trKey("macPermissions.desktopUse") },
  documents: { title: trKey("macPermissions.documents"), use: trKey("macPermissions.documentsUse") },
  downloads: { title: trKey("macPermissions.downloads"), use: trKey("macPermissions.downloadsUse") },
};
const SCREEN = [
  { id: "screen", title: trKey("macPermissions.screen"), use: trKey("macPermissions.screenUse") },
  { id: "accessibility", title: trKey("macPermissions.accessibility"), use: trKey("macPermissions.accessibilityUse") },
];
const STATE = { "granted": trKey("macPermissions.granted"), "denied": trKey("macPermissions.denied"), "not-asked": trKey("macPermissions.notAsked"), "not-needed": trKey("macPermissions.notNeeded"), "unknown": trKey("macPermissions.unknown") };
// Often enough to show the answer given on the Mac while this stays open on a phone.
const REFRESH_MS = 5000;

function Row({ id, title, use, state, isLost, action, onAction }) {
  return (
    <li className="nymp-row" data-testid={`mac-permission-${id}`}>
      <div className="nymp-head">
        <strong>{title}</strong>
        <span className={`nymp-state is-${state}`}>{STATE[state] && tr(STATE[state])}</span>
      </div>
      <p>{use}</p>
      {isLost && <p className="nymp-lost" role="alert">{tr("macPermissions.lost")}</p>}
      {action && <div className="nymp-action">
        <button type="button" className="ny-btn ny-btn--secondary" onClick={onAction}><span className="ny-btn-label">{action}</span></button>
        <small>{tr("macPermissions.needsMac")}</small>
      </div>}
    </li>
  );
}

function PermissionList({ api, view, onView }) {
  const [screen, setScreen] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    api("/api/mac-permissions").then(onView).catch(() => {});
    Promise.all([api("/api/screen-control"), api("/api/screen-control/helper")])
      .then(([control, helper]) => setScreen({ isOn: control?.computer?.enabled === true, permissions: helper?.permissions || null }))
      .catch(() => {});
  }, [api, onView]);
  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);
  const post = (url, body) => () => api(url, { method: "POST", body: JSON.stringify(body) }).then(() => { setError(""); load(); }, (failure) => setError(failure.message));
  const folder = (item) => {
    const state = item.isNeeded || item.state === "granted" ? item.state : "not-needed";
    const isRefused = state === "denied";
    const action = isRefused ? tr("macPermissions.openSettings") : state === "not-asked" || state === "unknown" ? tr("macPermissions.ask") : "";
    return <Row key={item.id} id={item.id} title={tr(FOLDERS[item.id].title)} use={tr(FOLDERS[item.id].use)} state={state} isLost={item.isLost && item.isNeeded} action={action}
      onAction={isRefused ? post("/api/mac-permissions/settings", {}) : post("/api/mac-permissions/ask", { folder: item.id })} />;
  };
  const grant = (item) => {
    const state = !screen.isOn ? "not-needed" : !screen.permissions ? "unknown" : screen.permissions[item.id] ? "granted" : "denied";
    return <Row key={item.id} id={item.id} title={tr(item.title)} use={tr(item.use)} state={state} action={state === "denied" ? tr("macPermissions.openSettings") : ""}
      onAction={post("/api/screen-control/helper/permissions", { grant: item.id })} />;
  };
  return (
    <>
      <p className="nymp-intro">{tr("macPermissions.intro", view.name)}</p>
      <p className="nymp-intro">{tr("macPermissions.agents")}</p>
      <ul className="nymp-list">{view.items.map(folder)}{screen && SCREEN.map(grant)}</ul>
      {error && <p className="nymp-lost" role="alert">{error}</p>}
    </>
  );
}

export function MacPermissionsSettings({ api }) {
  const [view, setView] = useState(null);
  const [isOpen, setOpen] = useState(false);
  useEffect(() => {
    let isActive = true;
    api("/api/mac-permissions").then((reply) => { if (isActive) setView(reply); }).catch(() => {});
    return () => { isActive = false; };
  }, [api]);
  if (!view?.isAvailable) return null;
  const isMissing = view.items.some((item) => item.isNeeded && item.state !== "granted");
  return (
    <>
      <article data-testid="mac-permissions-setting">
        <span className="setting-symbol"><AppIcon name="lock" /></span>
        <div>
          <strong>{tr("macPermissions.title")}</strong>
          <small className={isMissing ? "nymp-lost" : ""}>{tr(isMissing ? "macPermissions.someMissing" : "macPermissions.hint")}</small>
        </div>
        <button type="button" className="ny-btn ny-btn--secondary" onClick={() => setOpen(true)}><span className="ny-btn-label">{tr("macPermissions.review")}</span></button>
      </article>
      {isOpen && <Modal onClose={() => setOpen(false)} title={tr("macPermissions.title")} size="md">
        <PermissionList api={api} view={view} onView={setView} />
      </Modal>}
    </>
  );
}
