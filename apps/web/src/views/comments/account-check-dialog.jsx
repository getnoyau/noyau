// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { CONSENT_MODES } from "../../../../../packages/shared/comment-networks.js";
import { tr } from "../../i18n.js";
import { Banner } from "../../ui/banner.jsx";
import { Modal } from "../../ui/modal.jsx";
import { shownHandle } from "./account-field.jsx";
import "./comments.css";

const API_MODES = ["tap", "auto"];
const usesApi = ({ setup, mode, ownMode }) => setup?.action === "check" && API_MODES.includes(setup.kind === "own" ? ownMode : mode);
const sendsAlone = (network) => (network.isOn && CONSENT_MODES.includes(network.mode)) || (network.ownAnswersOn && CONSENT_MODES.includes(network.ownMode));

// Reads the account signed in to Chrome and asks before keeping it. The person signs in themselves; nothing is typed here.
export function AccountCheckDialog({ api, request, onClose, onNeedsConsent }) {
  const { project, network } = request;
  const through = usesApi(network) ? "api" : "browser";
  const base = `/api/projects/${encodeURIComponent(project.id)}/comments/networks/${network.id}`;
  const [found, setFound] = useState(null);
  const [error, setError] = useState("");
  const [isBusy, setIsBusy] = useState(true);
  const isStarted = useRef(false);
  const read = useCallback(async () => {
    setIsBusy(true); setError(""); setFound(null);
    try { setFound((await api(`${base}/check`, { method: "POST", body: JSON.stringify({ through }) })).check); } catch (failure) { setError(failure.message); } finally { setIsBusy(false); }
  }, [api, base, through]);
  // The click that opened this window asked for the check.
  useEffect(() => { if (!isStarted.current) { isStarted.current = true; void read(); } }, [read]);
  const name = (value) => shownHandle(network.id, value);
  const keep = async () => {
    if (network.handle && sendsAlone(network)) return onNeedsConsent(found.seen);
    setIsBusy(true); setError("");
    try { await api(base, { method: "PUT", body: JSON.stringify({ handle: found.seen }) }); onClose(true); } catch (failure) { setError(failure.message); setIsBusy(false); }
  };
  const isNew = found?.outcome === "match" && !network.handle;
  const isDone = found?.outcome === "match" && Boolean(network.handle);
  const isOther = found?.outcome === "otherAccount";
  const again = { label: tr("comments.checkAgain"), onClick: read, disabled: isBusy };
  const use = found?.seen && { label: tr("comments.checkUseButton", name(found.seen)), onClick: keep, disabled: isBusy };
  // A check changed what the page behind shows, even when nothing was kept.
  const close = () => onClose(Boolean(found));
  const actions = isBusy && !found ? [{ label: tr("common.cancel"), onClick: () => onClose(false) }]
    : isDone ? [{ label: tr("common.done"), variant: "primary", onClick: () => onClose(true) }]
    : isNew ? [{ label: tr("common.cancel"), onClick: close, disabled: isBusy }, { ...use, variant: "primary", busy: isBusy }]
    : isOther ? [{ label: tr("common.close"), onClick: close, disabled: isBusy }, use, { ...again, variant: "primary" }]
    : [{ label: tr("common.close"), onClick: close }, { ...again, variant: "primary" }];
  return <Modal open title={tr("comments.checkTitle", network.label)} description={tr("comments.dialogProject", project.name)} onClose={close} bodyClassName="cmt-dialog" actions={actions}>
    <div className="cmt-dialog-body" data-testid="comment-request" aria-live="polite">
      {isBusy && !found && <>
        <p className="cmt-why">{tr(through === "api" ? "comments.checkApiReading" : "comments.checkReading", network.label)}</p>
        {through === "browser" && <p className="cmt-why">{tr("comments.checkHands")}</p>}
      </>}
      {isDone && <Banner tone="success">{tr(through === "api" ? "comments.checkApiMatch" : "comments.checkMatch", name(found.seen))}</Banner>}
      {isNew && <Banner title={tr("comments.checkUse", name(found.seen))}>{tr("comments.checkUseHelp")}</Banner>}
      {isOther && <Banner tone={found.inSwitcher ? "success" : "warning"} title={tr("comments.checkOther", name(found.seen), name(network.handle))}>{tr(found.inSwitcher ? "comments.checkOtherSwitches" : "comments.checkOtherHelp", name(network.handle))}</Banner>}
      {found?.outcome === "signedOut" && <Banner tone="warning" title={tr("comments.checkSignedOut", network.label)}>{tr("comments.checkSignedOutHelp")}</Banner>}
      {found?.outcome === "unreadable" && <Banner tone="warning" title={tr("comments.checkUnreadable")}>{tr("comments.checkUnreadableHelp")}</Banner>}
      {error && <Banner tone="error">{error}</Banner>}
    </div>
  </Modal>;
}
