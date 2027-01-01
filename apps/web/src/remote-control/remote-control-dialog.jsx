// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { Switch } from "../ui/switch.jsx";
import { Modal } from "../ui/modal.jsx";
import { Skeleton } from "../ui/skeleton.jsx";
import { writeClipboard } from "../copy-text.js";
import { useBackLayer } from "../mobile/use-back-layer.js";
import { tr } from "../i18n.js";
import { lazyPart } from "../lazy-component.jsx";
import "./remote-control.css";

const ScreenUnlock = lazyPart(() => import("./screen-unlock.jsx"));
const ScreenView = lazyPart(() => import("./screen-view.jsx"));

const DOWNLOAD = "https://rustdesk.com/download";
// The form RustDesk reads on a computer and on a phone (1.4.9 and 1.5.5). Never a password in it.
export const rustDeskLink = (address) => `rustdesk://connection/new/${address}`;

export default function RemoteControlDialog({ api, onClose }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [isEditing, setEditing] = useState(false);
  const [isSaving, setSaving] = useState(false);
  const [isCopied, setCopied] = useState(false);
  const [screen, setScreen] = useState(null);
  const [isAsking, setAsking] = useState(false);
  const [ticket, setTicket] = useState("");
  // Phone back closes the window and leaves what was under it.
  useBackLayer(true, onClose);
  const adopt = (data) => { setInfo(data); setDraft(data.saved || data.address); setError(""); };

  useEffect(() => { api("/api/remote-control").then(adopt).catch((failure) => setError(failure.message)); }, [api]);
  // Only a computer whose screen helper can show its screen offers it here.
  useEffect(() => { api("/api/remote-screen").then(setScreen).catch(() => {}); }, [api]);

  const turn = async (enabled) => {
    try {
      const saved = await api("/api/remote-screen", { method: "PUT", body: JSON.stringify({ enabled }) });
      setScreen((current) => ({ ...current, enabled: saved.enabled }));
      if (!saved.enabled) setAsking(false);
      setError("");
    } catch (failure) {
      setError(failure.message);
    }
  };

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      // The detected address left as it is stays detected.
      const address = info.isDetected && draft.trim() === info.address ? "" : draft;
      adopt(await api("/api/remote-control", { method: "PUT", body: JSON.stringify({ address }) }));
      setEditing(false);
      setCopied(false);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(false);
    }
  };

  const copy = async () => setCopied(await writeClipboard(info.address));
  const showForm = Boolean(info) && (isEditing || !info.address);

  if (ticket) return <React.Suspense fallback={null}><ScreenView api={api} ticket={ticket} onClose={onClose} /></React.Suspense>;

  return (
    <Modal onClose={onClose} title={tr("remoteControl.title")} size="sm">
      {!info && !error && <Skeleton kind="list" count={2} label={tr("remoteControl.title")} />}
      {info && screen?.available && <section className="ny-remote ny-remote-window">
        <h3>{tr("remoteScreen.inWindow")}</h3>
        <label className="ny-remote-switch">
          <span>{tr("remoteScreen.allow")}</span>
          <Switch checked={screen.enabled === true} label={tr("remoteScreen.allow")} onChange={turn} />
        </label>
        {!screen.enabled ? null : isAsking
          ? <React.Suspense fallback={<Skeleton kind="list" count={1} label={tr("remoteScreen.inWindow")} />}><ScreenUnlock api={api} methods={screen.methods} onTicket={setTicket} /></React.Suspense>
          : <button type="button" className="ny-btn ny-btn--primary" onClick={() => setAsking(true)}><span className="ny-btn-label">{tr("remoteScreen.start")}</span></button>}
      </section>}
      {info && <section className="ny-remote">
        <h3>{tr("remoteControl.rustDesk")}</h3>
        {info.address ? <>
          <p>{tr("remoteControl.rustDeskHint")}</p>
          <a className="ny-btn ny-btn--primary ny-remote-open" href={rustDeskLink(info.address)}><span className="ny-btn-label">{tr("remoteControl.open")}</span></a>
          <div className="ny-remote-address">
            <code>{info.address}</code>
            <button type="button" className="ny-btn ny-btn--secondary" onClick={copy}><span className="ny-btn-label">{isCopied ? tr("remoteControl.copied") : tr("remoteControl.copy")}</span></button>
          </div>
          {info.isDetected && <p className="ny-remote-note">{tr("remoteControl.localOnly")}</p>}
        </> : <p>{tr("remoteControl.notFound")}</p>}
        {showForm && <form className="ny-remote-form" onSubmit={save}>
          <label htmlFor="ny-remote-input">{tr("remoteControl.addressLabel")}</label>
          <div>
            <input id="ny-remote-input" value={draft} onChange={(event) => setDraft(event.target.value)} autoComplete="off" spellCheck={false} />
            <button type="submit" className="ny-btn ny-btn--secondary" disabled={isSaving}><span className="ny-btn-label">{tr("remoteControl.save")}</span></button>
          </div>
        </form>}
        <p className="ny-remote-links">
          <a href={DOWNLOAD} target="_blank" rel="noreferrer">{tr("remoteControl.install")}</a>
          {info.address && !isEditing && <button type="button" onClick={() => setEditing(true)}>{tr("remoteControl.change")}</button>}
        </p>
      </section>}
      {error && <p className="ny-remote-error" role="alert">{error}</p>}
    </Modal>
  );
}
