// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { LANGUAGE, tr } from "../../i18n.js";
import { Banner } from "../../ui/banner.jsx";
import { Modal } from "../../ui/modal.jsx";
import { AccountCheckDialog } from "./account-check-dialog.jsx";
import { AccountField, sameHandle, useAccountChoice } from "./account-field.jsx";
import { planRequest, requestBody } from "./comment-request.js";
import { MODE_LABEL } from "./comment-texts.js";
import { ConsentBox, consentKind } from "./consent-box.jsx";
import { DailyField, isDailyNumber } from "./daily-field.jsx";
import { SenderForm } from "./sender-form.jsx";
import "./comments.css";

// A window that opens under the pointer does not take the click that was meant for the page below.
const ARM_MS = 600;
function useArmed() {
  const [isArmed, setIsArmed] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setIsArmed(true), ARM_MS); return () => clearTimeout(timer); }, []);
  return isArmed;
}

function useSend() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async (work) => {
    setBusy(true);
    setError("");
    try { await work(); return true; } catch (failure) { setError(failure.message); return false; } finally { setBusy(false); }
  };
  return { busy, error, setError, send };
}

function SettingsDialog({ api, request, onClose }) {
  const { project, network, sender, candidates, change } = request;
  const isArmed = useArmed();
  const { busy, error, setError, send } = useSend();
  const [ticked, setTicked] = useState({ others: false, own: false });
  const account = useAccountChoice(network, sender, candidates, () => { setTicked({ others: false, own: false }); setError(""); }, change.account);
  const [dailyMax, setDailyMax] = useState(String(change.dailyMax ?? network.dailyMax));
  const [ownDailyMax, setOwnDailyMax] = useState(String(change.ownDailyMax ?? network.ownDailyMax));
  const isNewAccount = !sameHandle(network.id, account.handle, network.handle);
  const plan = planRequest({ network, change, isNewAccount, dailyMax, ownDailyMax });
  const { mode, ownMode, asksOthers, asksOwn, showsOthers } = plan;
  const needsApi = !sender?.connected && ((showsOthers && ["auto", "tap"].includes(mode)) || (asksOwn && ownMode === "auto"));
  const title = asksOwn && !showsOthers ? tr("comments.dialogOwnTitle", network.label) : asksOwn ? tr("comments.dialogBothTitle", network.label) : tr("comments.dialogOthersTitle", network.label);
  const confirm = async () => {
    if (!account.handle) return setError(tr("comments.accountMissing"));
    if ((showsOthers && !isDailyNumber(dailyMax)) || (asksOwn && !isDailyNumber(ownDailyMax))) return setError(tr("comments.dailyWhole"));
    if ((asksOthers && !ticked.others) || (asksOwn && !ticked.own)) return setError(tr("comments.dialogTickFirst"));
    const body = requestBody({ plan, handle: account.handle, dailyMax, ownDailyMax });
    if (await send(() => api(`/api/projects/${encodeURIComponent(project.id)}/comments/networks/${network.id}`, { method: "PUT", body: JSON.stringify(body) }))) onClose(true);
  };
  const tick = (key) => (value) => { setTicked((before) => ({ ...before, [key]: value })); setError(""); };
  return <Modal open title={title} description={tr("comments.dialogProject", project.name)} dismissible={!busy} onClose={() => onClose(false)} bodyClassName="cmt-dialog"
    actions={[{ label: tr("common.cancel"), onClick: () => onClose(false), disabled: busy }, { label: tr("comments.dialogAllow"), variant: "primary", onClick: confirm, busy, disabled: busy || !isArmed }]}>
    <div className="cmt-dialog-body" data-testid="comment-request">
      <AccountField network={network} account={account} />
      {needsApi && <Banner tone="warning">{tr("comments.dialogNoApi", network.label)}</Banner>}
      {showsOthers && <section className="cmt-dialog-part">
        <h3>{tr("comments.dialogOthersMode", MODE_LABEL[mode])}</h3>
        {consentKind(mode) && <ConsentBox network={network} kind={consentKind(mode)} asks={asksOthers} checked={ticked.others} onCheck={tick("others")} />}
        <DailyField label={tr("comments.mostPerDay")} value={dailyMax} advice={network.adviceDailyMax} mostBySpacing={network.mostBySpacing} onChange={(value) => { setDailyMax(value); setError(""); }} />
      </section>}
      {asksOwn && <section className="cmt-dialog-part">
        <h3>{tr("comments.dialogOwnMode", MODE_LABEL[ownMode])}</h3>
        <p className="cmt-why">{tr("comments.dialogOwnHelp")}</p>
        <ConsentBox network={network} kind="own" asks checked={ticked.own} onCheck={tick("own")} />
        <DailyField label={tr("comments.ownMostPerDay")} value={ownDailyMax} advice={network.ownAdviceDailyMax} onChange={(value) => { setOwnDailyMax(value); setError(""); }} />
      </section>}
      {error && <p className="cmt-error" role="alert">{error}</p>}
    </div>
  </Modal>;
}

function ConnectDialog({ api, request, onClose }) {
  const { project, network } = request;
  const { busy, error, send } = useSend();
  const save = (body) => send(() => api(`/api/projects/${encodeURIComponent(project.id)}/comments/senders/${network.id}`, { method: "PUT", body: JSON.stringify(body) }));
  return <Modal open title={tr("comments.connectSocial", network.label)} description={tr("comments.dialogProject", project.name)} dismissible={!busy} onClose={() => onClose(false)} bodyClassName="cmt-dialog">
    <div className="cmt-dialog-body" data-testid="comment-request">
      <p className="cmt-why">{tr("comments.dialogKeyStays")}</p>
      <SenderForm networkId={network.id} label={network.label} onSave={save} onClose={onClose} />
      {error && <p className="cmt-error" role="alert">{error}</p>}
    </div>
  </Modal>;
}

function StartDialog({ api, request, onClose }) {
  const { project } = request;
  const isArmed = useArmed();
  const { busy, error, send } = useSend();
  // Kept when the launch fails: trying again launches the same run instead of adding one.
  const runId = useRef(null);
  const start = async () => {
    const base = `/api/projects/${encodeURIComponent(project.id)}/playbooks`;
    const isStarted = await send(async () => {
      runId.current ||= (await api(base, { method: "POST", body: JSON.stringify({ playbookId: "useful-comments" }) })).run.id;
      await api(`${base}/${runId.current}/launch`, { method: "POST", body: JSON.stringify({ founderLanguage: LANGUAGE }) });
    });
    if (isStarted) onClose(true);
  };
  return <Modal open title={tr("comments.startTitle")} description={tr("comments.dialogProject", project.name)} dismissible={!busy} onClose={() => onClose(false)} bodyClassName="cmt-dialog"
    actions={[{ label: tr("common.cancel"), onClick: () => onClose(false), disabled: busy }, { label: tr("comments.startConfirm"), variant: "primary", onClick: start, busy, disabled: busy || !isArmed }]}>
    <div className="cmt-dialog-body" data-testid="comment-request">
      <p className="cmt-why">{tr("comments.startEveryDay")}</p>
      <ul className="cmt-dialog-list">
        <li>{tr("comments.startFinds")}</li>
        <li>{tr("comments.startAnswers")}</li>
        <li>{tr("comments.startQuota")}</li>
      </ul>
      <p className="cmt-why">{tr("comments.startNothingSent")}</p>
      {error && <p className="cmt-error" role="alert">{error}</p>}
    </div>
  </Modal>;
}

function RoundDialog({ api, request, onClose }) {
  const { project, round, networks } = request;
  const isArmed = useArmed();
  const { busy, error, send } = useSend();
  const names = (ids) => networks.filter(({ id }) => ids.includes(id)).map(({ label }) => label).join(", ");
  const start = async () => { if (await send(() => api(`/api/projects/${encodeURIComponent(project.id)}/comments/round`, { method: "POST", body: "{}" }))) onClose(true); };
  return <Modal open title={tr("comments.roundTitle")} description={tr("comments.dialogProject", project.name)} dismissible={!busy} onClose={() => onClose(false)} bodyClassName="cmt-dialog"
    actions={[{ label: tr("common.cancel"), onClick: () => onClose(false), disabled: busy }, { label: tr("comments.roundConfirm"), variant: "primary", onClick: start, busy, disabled: busy || !isArmed }]}>
    <div className="cmt-dialog-body" data-testid="comment-request">
      <ul className="cmt-dialog-list">
        <li>{round.sendsAlone.length ? tr("comments.roundAlone", names(round.sendsAlone)) : tr("comments.roundNoneAlone")}</li>
        {round.prepares.length > 0 && round.sendsAlone.length > 0 && <li>{tr("comments.roundPrepares", names(round.prepares))}</li>}
      </ul>
      <p className="cmt-why">{tr("comments.roundLimits")}</p>
      {round.asksPermission && <Banner tone="warning">{tr("comments.roundAsks")}</Banner>}
      {error && <p className="cmt-error" role="alert">{error}</p>}
    </div>
  </Modal>;
}

// Noyau's own window over a plugin's page, for what only a person may give. Every name and number shown comes from the server.
export default function CommentRequestDialog(props) {
  // The account seen in Chrome replaces one that comments by itself: that is allowed again, in full view.
  const [seen, setSeen] = useState(null);
  if (seen) {
    const { request } = props;
    return <SettingsDialog {...props} request={{ ...request, candidates: [{ handle: seen, source: "chrome" }, ...(request.candidates || [])], change: { account: seen } }} />;
  }
  if (props.request.op === "account") return <AccountCheckDialog {...props} onNeedsConsent={setSeen} />;
  if (props.request.op === "round") return <RoundDialog {...props} />;
  if (props.request.op === "start") return <StartDialog {...props} />;
  return props.request.op === "connect" ? <ConnectDialog {...props} /> : <SettingsDialog {...props} />;
}
