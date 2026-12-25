// SPDX-License-Identifier: AGPL-3.0-only
import React, { useId, useState } from "react";
import { AppIcon } from "../../app-icon.jsx";
import { tr, trCount } from "../../i18n.js";
import { Banner } from "../../ui/banner.jsx";
import { Button } from "../../ui/button.jsx";
import { Card } from "../../ui/card.jsx";
import { Checkbox } from "../../ui/checkbox.jsx";
import { Chip } from "../../ui/chip.jsx";
import { Field, TextArea, TextInput } from "../../ui/field.jsx";
import { Segmented } from "../../ui/segmented.jsx";
import { SettingsRow } from "../../ui/settings-row.jsx";
import { Switch } from "../../ui/switch.jsx";
import { BROWSER_AUTO_RISK, BROWSER_PREPARED_RISK, MODE_LABEL, shortDate, waitText } from "./comment-texts.js";

const sameHandle = (a, b) => String(a || "").trim().replace(/^@/, "").toLowerCase() === String(b || "").trim().replace(/^@/, "").toLowerCase();

function NetworkForm({ network, sender, onSave, onCancel }) {
  const riskId = useId();
  const consentId = useId();
  const ownConsentId = useId();
  const commentsToggleId = useId();
  const ownToggleId = useId();
  const defaultMode = !network.isOn && network.id === "youtube" && sender?.connected && network.modes.includes("auto") ? "auto" : (network.mode || "copy");
  const [handle, setHandle] = useState(network.handle || (sender?.connected ? sender.handle : ""));
  const [commentsOn, setCommentsOn] = useState(network.isOn || !network.ownAnswersOn);
  const [dailyMax, setDailyMax] = useState(String(network.dailyMax));
  const [mode, setMode] = useState(defaultMode);
  const [ownAnswersOn, setOwnAnswersOn] = useState(Boolean(network.ownAnswersOn));
  const [ownMode, setOwnMode] = useState(network.ownMode || (network.ownModes?.includes("auto") && sender?.connected ? "auto" : "copy"));
  const [ownDailyMax, setOwnDailyMax] = useState(String(network.ownDailyMax || 20));
  const [confirmRisk, setConfirmRisk] = useState(false);
  const [confirmConsent, setConfirmConsent] = useState(false);
  const [confirmOwnConsent, setConfirmOwnConsent] = useState(false);
  const [handleError, setHandleError] = useState("");
  const [dailyError, setDailyError] = useState("");
  const [ownDailyError, setOwnDailyError] = useState("");
  const [confirmError, setConfirmError] = useState("");
  const [busy, setBusy] = useState(false);
  const needsRiskConfirm = commentsOn && (
    (mode === "browserAuto" && (network.mode !== "browserAuto" || !network.browserAutoConfirmedAt || !sameHandle(handle, network.handle)))
    || (mode === "browser" && (network.mode !== "browser" || !network.browserConfirmedAt || !sameHandle(handle, network.handle)))
  );
  const needsAutoConsent = commentsOn && mode === "auto" && (network.mode !== "auto" || !network.autoConsentAt || !sameHandle(handle, network.handle));
  const needsOwnConsent = ownAnswersOn && ownMode === "auto" && (network.ownMode !== "auto" || !network.ownConsentAt || !sameHandle(handle, network.handle));
  const ownCeiling = network.ownHighestDailyMax || 50;
  const submit = async (event) => {
    event.preventDefault();
    if ((commentsOn || ownAnswersOn) && !handle.trim()) return setHandleError(tr("comments.accountMissing"));
    const parsedMax = Number(dailyMax);
    if (commentsOn && (!Number.isInteger(parsedMax) || parsedMax < 1 || parsedMax > network.highestDailyMax)) return setDailyError(tr("comments.dailyRange", network.highestDailyMax));
    const parsedOwnMax = Number(ownDailyMax);
    if (ownAnswersOn && (!Number.isInteger(parsedOwnMax) || parsedOwnMax < 1 || parsedOwnMax > ownCeiling)) return setOwnDailyError(tr("comments.dailyRange", ownCeiling));
    if (needsRiskConfirm && !confirmRisk) return setConfirmError(tr("comments.riskRequired"));
    if (needsAutoConsent && !confirmConsent) return setConfirmError(tr("comments.autoConsentRequired"));
    if (needsOwnConsent && !confirmOwnConsent) return setConfirmError(tr("comments.ownConsentRequired"));
    setBusy(true);
    try {
      const payload = {
        isOn: commentsOn, handle,
        ...(commentsOn ? { dailyMax: parsedMax, mode } : {}),
        ...(network.ownModes?.length ? { ownAnswersOn, ownMode, ownDailyMax: parsedOwnMax } : {}),
        ...(commentsOn && (mode === "browserAuto" || mode === "browser") ? { confirmRisk: true } : {}),
        ...(commentsOn && mode === "auto" ? { confirmConsent: true } : {}),
        ...(ownAnswersOn && ownMode === "auto" ? { confirmOwnConsent: true } : {}),
      };
      if (await onSave(payload)) onCancel();
    } finally { setBusy(false); }
  };
  return <form className="cmt-form" onSubmit={submit}>
    <Field label={tr("comments.accountOn", network.label)} hint={tr("comments.accountHint")} error={handleError}><TextInput value={handle} autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(event) => { setHandle(event.target.value); setHandleError(""); }} /></Field>
    {network.ownModes?.length > 0 && <div className="cmt-consent">
      <Checkbox id={commentsToggleId} label={tr("comments.othersCommentsToggle")} checked={commentsOn} onChange={(event) => { setCommentsOn(event.target.checked); setConfirmError(""); }} />
      <label htmlFor={commentsToggleId}>{tr("comments.othersCommentsToggle")}</label>
    </div>}
    {commentsOn && <>
      {network.modes.length > 1 && <div className="cmt-daily"><span className="nyp-field-label">{tr("comments.howSent")}</span>
        <Segmented label={tr("comments.howSent")} value={mode} onChange={(value) => { setMode(value); setConfirmRisk(false); setConfirmConsent(false); setConfirmError(""); }} options={network.modes.map((id) => ({ value: id, label: MODE_LABEL[id] || id }))} /></div>}
      {(mode === "tap" || mode === "auto") && network.id === "youtube" && (
        sender?.connected
          ? <p className="cmt-why">{tr("comments.senderConnectedAs", sender.handle, sender.title || sender.channelId)}</p>
          : <Banner tone="warning">{tr("comments.senderMissingHint")}</Banner>
      )}
      {mode === "auto" && <>
        <Banner tone="info" title={tr("comments.autoConsentTitle")}>{tr("comments.autoConsentBody")}</Banner>
        {needsAutoConsent && <div className="cmt-consent">
          <Checkbox id={consentId} label={tr("comments.autoConsentCheck")} checked={confirmConsent} onChange={(event) => { setConfirmConsent(event.target.checked); setConfirmError(""); }} />
          <label htmlFor={consentId}>{tr("comments.autoConsentCheck")}</label>
        </div>}
        {confirmError && <p className="cmt-error" role="alert">{confirmError}</p>}
      </>}
      {mode === "browser" && <>
        <Banner tone="warning" title={tr("comments.browserRiskTitle")}>{BROWSER_PREPARED_RISK[network.id]}</Banner>
        {needsRiskConfirm && <div className="cmt-consent">
          <Checkbox id={riskId} label={tr("comments.confirmBrowserRisk")} checked={confirmRisk} onChange={(event) => { setConfirmRisk(event.target.checked); setConfirmError(""); }} />
          <label htmlFor={riskId}>{tr("comments.confirmBrowserRisk")}</label>
        </div>}
        {confirmError && <p className="cmt-error" role="alert">{confirmError}</p>}
      </>}
      {mode === "browserAuto" && <>
        <Banner tone="warning" title={tr("comments.browserAutoRiskTitle")}>{BROWSER_AUTO_RISK[network.id]}</Banner>
        {needsRiskConfirm && <div className="cmt-consent">
          <Checkbox id={riskId} label={tr("comments.confirmRisk")} checked={confirmRisk} onChange={(event) => { setConfirmRisk(event.target.checked); setConfirmError(""); }} />
          <label htmlFor={riskId}>{tr("comments.confirmRisk")}</label>
        </div>}
        {confirmError && <p className="cmt-error" role="alert">{confirmError}</p>}
      </>}
      <Field label={tr("comments.mostPerDay")} hint={tr("comments.ceilingHint", network.highestDailyMax)} error={dailyError}>
        <TextInput type="number" inputMode="numeric" min={1} max={network.highestDailyMax} step={1} value={dailyMax} onChange={(event) => { setDailyMax(event.target.value); setDailyError(""); }} />
      </Field>
    </>}
    {network.ownModes?.length > 0 && <div className="cmt-own-section">
      <div className="cmt-consent">
        <Checkbox id={ownToggleId} label={tr("comments.ownAnswersToggle")} checked={ownAnswersOn} onChange={(event) => { setOwnAnswersOn(event.target.checked); setConfirmError(""); }} />
        <label htmlFor={ownToggleId}>{tr("comments.ownAnswersToggle")}</label>
      </div>
      {ownAnswersOn && <>
        {network.ownModes.length > 1 && <div className="cmt-daily"><span className="nyp-field-label">{tr("comments.ownModeLabel")}</span>
          <Segmented label={tr("comments.ownModeLabel")} value={ownMode} onChange={(value) => { setOwnMode(value); setConfirmOwnConsent(false); setConfirmError(""); }} options={network.ownModes.map((id) => ({ value: id, label: MODE_LABEL[id] || id }))} /></div>}
        {(ownMode === "auto" || ownMode === "tap") && (
          sender?.connected
            ? <p className="cmt-why">{tr("comments.senderConnectedAs", sender.handle, sender.title || sender.accountId || sender.channelId)}</p>
            : <Banner tone="warning">{tr("comments.socialSenderMissingHint", network.label)}</Banner>
        )}
        {sender?.notTriedOnRealService && (ownMode === "auto" || ownMode === "tap") && <p className="cmt-why">{tr("comments.notTriedRealService")}</p>}
        {ownMode === "auto" && needsOwnConsent && <div className="cmt-consent">
          <Checkbox id={ownConsentId} label={tr("comments.ownConsentCheck", network.label)} checked={confirmOwnConsent} onChange={(event) => { setConfirmOwnConsent(event.target.checked); setConfirmError(""); }} />
          <label htmlFor={ownConsentId}>{tr("comments.ownConsentCheck", network.label)}</label>
        </div>}
        {ownMode === "auto" && confirmError && !needsRiskConfirm && !needsAutoConsent && <p className="cmt-error" role="alert">{confirmError}</p>}
        <Field label={tr("comments.ownMostPerDay")} hint={tr("comments.ceilingHint", ownCeiling)} error={ownDailyError}>
          <TextInput type="number" inputMode="numeric" min={1} max={ownCeiling} step={1} value={ownDailyMax} onChange={(event) => { setOwnDailyMax(event.target.value); setOwnDailyError(""); }} />
        </Field>
      </>}
    </div>}
    <div className="cmt-actions"><Button type="submit" variant="primary" busy={busy}>{tr((network.isOn || network.ownAnswersOn) ? "common.save" : "comments.turnOn")}</Button><Button variant="ghost" onClick={onCancel}>{tr("common.cancel")}</Button></div>
  </form>;
}

function SocialSenderSection({ networkId, label, sender, onAction }) {
  const [open, setOpen] = useState(false);
  const [accessToken, setAccessToken] = useState("");
  const [accountId, setAccountId] = useState("");
  const [handle, setHandle] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      if (await onAction("PUT", `/senders/${networkId}`, { accessToken, accountId, handle })) {
        setAccessToken(""); setAccountId(""); setHandle(""); setOpen(false);
      }
    } finally { setBusy(false); }
  };
  return <div className="cmt-sender" data-testid={`${networkId}-sender`}>
    <SettingsRow label={tr("comments.socialSender", label)} hint={sender?.connected ? tr("comments.senderConnectedAs", sender.handle, sender.title || sender.accountId) : tr("comments.socialSenderHelp", label)}>
      {sender?.connected
        ? <Button size="sm" variant="ghost" onClick={() => onAction("DELETE", `/senders/${networkId}`)}>{tr("common.disconnect")}</Button>
        : <Button size="sm" onClick={() => setOpen((was) => !was)}>{open ? tr("common.cancel") : tr("comments.connectSocial", label)}</Button>}
    </SettingsRow>
    {open && !sender?.connected && <form className="cmt-form" onSubmit={submit}>
      <Field label={tr("comments.accessToken")}><TextInput type="password" autoComplete="off" value={accessToken} onChange={(event) => setAccessToken(event.target.value)} /></Field>
      <Field label={tr("comments.accountOn", label)}><TextInput autoComplete="off" value={handle} onChange={(event) => setHandle(event.target.value)} /></Field>
      <Field label={tr("comments.accountIdOptional")}><TextInput autoComplete="off" value={accountId} onChange={(event) => setAccountId(event.target.value)} /></Field>
      <div className="cmt-actions"><Button type="submit" variant="primary" busy={busy}>{tr("comments.saveConnection")}</Button><Button variant="ghost" onClick={() => setOpen(false)}>{tr("common.cancel")}</Button></div>
    </form>}
  </div>;
}

function YouTubeSenderSection({ sender, onAction }) {
  const [open, setOpen] = useState(false);
  const [accessToken, setAccessToken] = useState("");
  const [refreshToken, setRefreshToken] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      if (await onAction("PUT", "/senders/youtube", { accessToken, refreshToken, clientId, clientSecret })) {
        setAccessToken(""); setRefreshToken(""); setClientId(""); setClientSecret(""); setOpen(false);
      }
    } finally { setBusy(false); }
  };
  return <div className="cmt-sender" data-testid="youtube-sender">
    <SettingsRow label={tr("comments.youtubeSender")} hint={sender?.connected ? tr("comments.senderConnectedAs", sender.handle, sender.title || sender.channelId) : tr("comments.youtubeSenderHelp")}>
      {sender?.connected
        ? <Button size="sm" variant="ghost" onClick={() => onAction("DELETE", "/senders/youtube")}>{tr("common.disconnect")}</Button>
        : <Button size="sm" onClick={() => setOpen((was) => !was)}>{open ? tr("common.cancel") : tr("comments.connectYoutube")}</Button>}
    </SettingsRow>
    {open && !sender?.connected && <form className="cmt-form" onSubmit={submit}>
      <Field label={tr("comments.accessToken")}><TextInput type="password" autoComplete="off" value={accessToken} onChange={(event) => setAccessToken(event.target.value)} /></Field>
      <Field label={tr("comments.refreshToken")}><TextInput type="password" autoComplete="off" value={refreshToken} onChange={(event) => setRefreshToken(event.target.value)} /></Field>
      <Field label={tr("comments.clientId")}><TextInput autoComplete="off" value={clientId} onChange={(event) => setClientId(event.target.value)} /></Field>
      <Field label={tr("comments.clientSecret")}><TextInput type="password" autoComplete="off" value={clientSecret} onChange={(event) => setClientSecret(event.target.value)} /></Field>
      <div className="cmt-actions"><Button type="submit" variant="primary" busy={busy}>{tr("comments.saveConnection")}</Button><Button variant="ghost" onClick={() => setOpen(false)}>{tr("common.cancel")}</Button></div>
    </form>}
  </div>;
}

export function NetworksCard({ networks, senders = {}, onAction }) {
  const [editing, setEditing] = useState(null);
  const save = (id, body) => onAction("PUT", `/networks/${id}`, body);
  const hintOf = (network) => {
    if (!network.isOn && !network.ownAnswersOn) return "";
    if (network.blocked) return waitText(network.blocked);
    const parts = [tr("comments.fromAccount", network.handle)];
    if (network.isOn) {
      if (network.mode !== "copy") parts.push(MODE_LABEL[network.mode] || network.mode);
      parts.push(trCount(network.dailyMax, "comments.perDayOne", "comments.perDayMany"));
    }
    if (network.ownAnswersOn) {
      parts.push(`${tr("comments.ownAnswerBadge")} (${MODE_LABEL[network.ownMode] || network.ownMode}, ${network.ownDailyMax}/d)`);
    }
    return parts.join(" · ");
  };
  const youtube = networks.find((network) => network.id === "youtube");
  const showYoutubeSender = Boolean(senders.youtube?.connected || editing === "youtube" || (youtube?.isOn && (youtube.mode === "tap" || youtube.mode === "auto")) || (youtube?.ownAnswersOn && (youtube.ownMode === "tap" || youtube.ownMode === "auto")));
  const replySenders = ["instagram", "facebook", "threads", "tiktok"]
    .map((id) => networks.find((n) => n.id === id))
    .filter((network) => network && (senders[network.id]?.connected || editing === network.id || (network.ownAnswersOn && (network.ownMode === "tap" || network.ownMode === "auto"))));
  return <Card title={tr("comments.networks")} description={tr("comments.networksHelp")} data-testid="comment-networks">
    {networks.map((network) => {
      const active = Boolean(network.isOn || network.ownAnswersOn);
      return <React.Fragment key={network.id}>
        <SettingsRow label={network.label} hint={hintOf(network)}>
          {active && network.blocked && <Button size="sm" onClick={() => onAction("POST", `/networks/${network.id}/resume`)}>{tr("common.resume")}</Button>}
          {active && editing !== network.id && <Button size="sm" variant="ghost" aria-label={tr("comments.editNetwork", network.label)} onClick={() => setEditing(network.id)}>{tr("common.edit")}</Button>}
          <Switch label={network.label} checked={active || editing === network.id} onChange={(isOn) => {
            if (isOn) return setEditing(network.id);
            setEditing(null);
            return active ? save(network.id, { isOn: false, ...(network.ownModes?.length ? { ownAnswersOn: false } : {}) }) : null;
          }} />
        </SettingsRow>
        {editing === network.id && <NetworkForm network={network} sender={senders[network.id]} onSave={(body) => save(network.id, body)} onCancel={() => setEditing(null)} />}
      </React.Fragment>;
    })}
    {showYoutubeSender && <YouTubeSenderSection sender={senders.youtube} onAction={onAction} />}
    {replySenders.map((network) => <SocialSenderSection key={network.id} networkId={network.id} label={network.label} sender={senders[network.id]} onAction={onAction} />)}
  </Card>;
}

export function TopicsCard({ topics, onAction }) {
  const [text, setText] = useState("");
  const save = (next) => onAction("PUT", "/topics", { topics: next });
  return <Card title={tr("comments.subjects")} description={tr("comments.subjectsHelp")} data-testid="comment-topics">
    <div className="cmt-section">
      {topics.length > 0 && <div className="cmt-chips">{topics.map((topic) => <Chip key={topic} onRemove={() => save(topics.filter((item) => item !== topic))} removeLabel={tr("comments.removeSubject", topic)}>{topic}</Chip>)}</div>}
      <form className="cmt-inline" onSubmit={async (event) => { event.preventDefault(); if (text.trim() && await save([...topics, text])) setText(""); }}>
        <TextInput aria-label={tr("comments.newSubject")} placeholder={tr("comments.newSubject")} value={text} maxLength={80} onChange={(event) => setText(event.target.value)} />
        <Button type="submit">{tr("common.add")}</Button>
      </form>
    </div>
  </Card>;
}

const VERDICT = { allowed: tr("comments.ruleAllowed"), notAllowed: tr("comments.ruleNotAllowed"), unsure: tr("comments.ruleUnsure") };

function communityHint(community) {
  if (!community.hasRules) return tr("comments.rulesNeeded");
  if (community.isOld) return tr("comments.whyRulesOld");
  if (!community.verdict) return tr("comments.rulesWaiting");
  return `${VERDICT[community.verdict]} · ${community.reason} · ${shortDate(community.rulesAt)}`;
}

export function CommunitiesCard({ communities, onAction }) {
  const [editing, setEditing] = useState(null);
  const [rules, setRules] = useState("");
  const [name, setName] = useState("");
  const edit = (next) => { setEditing(next); setRules(""); };
  return <Card title={tr("comments.subreddits")} description={tr("comments.subredditsHelp")} data-testid="comment-communities">
    {communities.map((community) => <React.Fragment key={community.name}>
      <SettingsRow label={`r/${community.name}`} hint={communityHint(community)}>
        {editing !== community.name && <Button size="sm" onClick={() => edit(community.name)}>{tr("comments.pasteRules")}</Button>}
        <Button size="sm" variant="ghost" aria-label={tr("comments.removeSubreddit", community.name)} onClick={() => onAction("DELETE", `/communities/${community.name}`)}>{tr("common.remove")}</Button>
      </SettingsRow>
      {editing === community.name && <form className="cmt-form" onSubmit={async (event) => { event.preventDefault(); if (await onAction("PUT", `/communities/${community.name}`, { rules })) edit(null); }}>
        <Field label={tr("comments.rulesOf", community.name)}><TextArea rows={6} value={rules} onChange={(event) => setRules(event.target.value)} /></Field>
        <div className="cmt-actions"><Button type="submit" variant="primary">{tr("common.save")}</Button><Button variant="ghost" onClick={() => edit(null)}>{tr("common.cancel")}</Button>
          <Button variant="ghost" icon={<AppIcon name="external" size={14} />} href={`https://www.reddit.com/r/${community.name}/about/rules`} target="_blank" rel="noreferrer">{tr("comments.openRules")}</Button></div>
      </form>}
    </React.Fragment>)}
    <div className="cmt-section"><form className="cmt-inline" onSubmit={async (event) => { event.preventDefault(); if (name.trim() && await onAction("POST", "/communities", { name })) { edit(name.trim().replace(/^\/?r\//i, "").toLowerCase()); setName(""); } }}>
      <TextInput aria-label={tr("comments.newSubreddit")} placeholder={tr("comments.newSubreddit")} value={name} autoCapitalize="none" autoCorrect="off" onChange={(event) => setName(event.target.value)} />
      <Button type="submit">{tr("common.add")}</Button>
    </form></div>
  </Card>;
}
