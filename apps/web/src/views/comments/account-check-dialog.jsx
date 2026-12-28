// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AUTO_SWITCHERS, CONSENT_MODES } from "../../../../../packages/shared/comment-networks.js";
import { tr } from "../../i18n.js";
import { useArmed } from "./use-armed.js";
import { Banner } from "../../ui/banner.jsx";
import { Modal } from "../../ui/modal.jsx";
import { shownHandle } from "./account-field.jsx";
import { ACTION_LABEL, goToPlace } from "./comment-texts.js";
import { reasonText } from "./setup-text.js";
import "./comments.css";
import { stopKeyName } from "../../screen-control/stop-keys.js";

const API_MODES = ["tap", "auto"];
// The kind of sending that waits for a check: comments first, else the answers.
const usesApi = ({ setup, mode, ownMode }) => {
  const kind = setup?.action === "check" ? setup.kind : setup?.kinds?.own?.action === "check" ? "own" : null;
  return Boolean(kind) && API_MODES.includes(kind === "own" ? ownMode : mode);
};
const sendsAlone = (network) => (network.isOn && CONSENT_MODES.includes(network.mode)) || (network.ownAnswersOn && CONSENT_MODES.includes(network.ownMode));

// Reads the account signed in to Chrome and asks before keeping it. The person signs in themselves; nothing is typed here.
export function AccountCheckDialog({ api, request, onClose, onNeedsConsent }) {
  const { project, network, chromeWay } = request;
  const through = usesApi(network) ? "api" : "browser";
  const base = `/api/projects/${encodeURIComponent(project.id)}/comments/networks/${network.id}`;
  // Nothing can be read on this computer yet: the window says what is missing instead of trying.
  const missing = through === "browser" && !chromeWay ? request.computerMissing : null;
  const [found, setFound] = useState(null);
  const [error, setError] = useState("");
  // Without Noyau for Chrome the mouse moves by itself: the person is told, and starts it.
  const movesMouse = through === "browser" && chromeWay === "screen";
  const [isWaiting, setIsWaiting] = useState(movesMouse);
  const [isBusy, setIsBusy] = useState(!movesMouse && !missing);
  const isArmed = useArmed();
  const running = useRef(null);
  const isStarted = useRef(false);
  const read = useCallback(async () => {
    setIsWaiting(false); setIsBusy(true); setError(""); setFound(null);
    running.current = new AbortController();
    try { setFound((await api(`${base}/check`, { method: "POST", body: JSON.stringify({ through }), signal: running.current.signal })).check); } catch (failure) { setError(reasonText({ code: failure.body?.code, message: failure.message })); } finally { setIsBusy(false); }
  }, [api, base, through]);
  // The click that opened this window asked for the check.
  useEffect(() => { if (!isStarted.current && !movesMouse && !missing) { isStarted.current = true; void read(); } }, [read, movesMouse, missing]);
  const name = (value) => shownHandle(network.id, value);
  const keep = async () => {
    if (network.handle && sendsAlone(network)) return onNeedsConsent(found.seen);
    setIsBusy(true); setError("");
    try { await api(base, { method: "PUT", body: JSON.stringify({ handle: found.seen }) }); onClose(true); } catch (failure) { setError(reasonText({ code: failure.body?.code, message: failure.message })); setIsBusy(false); }
  };
  const isNew = found?.outcome === "match" && !network.handle;
  const isDone = found?.outcome === "match" && Boolean(network.handle);
  const isOther = found?.outcome === "otherAccount";
  const switches = isOther && found.inSwitcher && network.isOn && network.mode === "browserAuto" && network.switchConsentAt && AUTO_SWITCHERS.has(network.id);
  const again = { label: tr("comments.checkAgain"), onClick: read, disabled: isBusy };
  const use = found?.seen && { label: tr("comments.checkUseButton", name(found.seen)), onClick: keep, disabled: isBusy };
  // A check changed what the page behind shows, even when nothing was kept.
  const close = () => { running.current?.abort(); onClose(Boolean(found)); };
  const leadTo = (action, variant) => ({ label: ACTION_LABEL[action], variant, onClick: () => { onClose(false); goToPlace(action); } });
  // With two steps to offer, × closes: a third button would not fit in French.
  const actions = missing ? [!(missing.action && missing.alsoAction) && { label: tr("common.close"), onClick: close }, missing.alsoAction && leadTo(missing.alsoAction, missing.action ? undefined : "primary"), missing.action && leadTo(missing.action, "primary")].filter(Boolean)
    : isWaiting ? [{ label: tr("common.cancel"), onClick: () => onClose(false) }, { label: tr("comments.checkStart"), variant: "primary", onClick: read, disabled: !isArmed }]
    : isBusy && !found ? [{ label: tr("comments.checkStop"), onClick: close }]
    : isDone ? [{ label: tr("common.done"), variant: "primary", onClick: () => onClose(true) }]
    : isNew ? [{ label: tr("common.cancel"), onClick: close, disabled: isBusy }, { ...use, variant: "primary", busy: isBusy }]
    : switches ? [use, { label: tr("common.done"), variant: "primary", onClick: () => onClose(true) }]
    : isOther ? [{ label: tr("common.close"), onClick: close, disabled: isBusy }, use, { ...again, variant: "primary" }]
    : [{ label: tr("common.close"), onClick: close }, { ...again, variant: "primary" }];
  return <Modal open title={tr("comments.checkTitle", network.label)} description={tr("comments.dialogProject", project.name)} onClose={close} bodyClassName="cmt-dialog" actions={actions}>
    <div className="cmt-dialog-body" data-testid="comment-request" aria-live="polite">
      {missing && <Banner tone="warning" title={tr("comments.checkMissing")}>{reasonText(missing)}</Banner>}
      {isWaiting && <Banner title={tr("comments.checkMoves")}>{tr("comments.checkMovesHelp", network.label, stopKeyName())}</Banner>}
      {isBusy && !found && <>
        <p className="cmt-why">{tr(through === "api" ? "comments.checkApiReading" : "comments.checkReading", network.label)}</p>
        {movesMouse && <p className="cmt-why">{tr("comments.checkHands", stopKeyName())}</p>}
      </>}
      {isDone && <Banner tone="success">{tr(through === "api" ? "comments.checkApiMatch" : "comments.checkMatch", name(found.seen))}</Banner>}
      {isNew && <Banner title={tr("comments.checkUse", name(found.seen))}>{tr("comments.checkUseHelp")}</Banner>}
      {movesMouse && (isDone || isNew || switches) && <p className="cmt-why">{tr("comments.checkStaysOpen")}</p>}
      {isOther && <Banner tone={switches ? "info" : "warning"} title={tr("comments.checkOther", name(found.seen), name(network.handle))}>{tr(switches ? "comments.checkOtherSwitches" : found.inSwitcher ? "comments.checkOtherThere" : "comments.checkOtherHelp", name(network.handle))}</Banner>}
      {found?.outcome === "signedOut" && <Banner tone="warning" title={tr("comments.checkSignedOut", network.label)}>{tr("comments.checkSignedOutHelp")}</Banner>}
      {found?.outcome === "unreadable" && <Banner tone="warning" title={tr("comments.checkUnreadable")}>{tr("comments.checkUnreadableHelp")}</Banner>}
      {error && <Banner tone="error">{error}</Banner>}
    </div>
  </Modal>;
}
