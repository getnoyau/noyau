// SPDX-License-Identifier: AGPL-3.0-only
import React, { useId, useState } from "react";
import { AppIcon } from "../../app-icon.jsx";
import { tr, trCount } from "../../i18n.js";
import { MenuSelect } from "../../shell/menu-select.jsx";
import { Banner } from "../../ui/banner.jsx";
import { Button } from "../../ui/button.jsx";
import { Card } from "../../ui/card.jsx";
import { Checkbox } from "../../ui/checkbox.jsx";
import { Chip } from "../../ui/chip.jsx";
import { Field, TextArea, TextInput } from "../../ui/field.jsx";
import { SettingsRow } from "../../ui/settings-row.jsx";
import { Switch } from "../../ui/switch.jsx";
import { AccountField, sameHandle, shownHandle, useAccountChoice } from "./account-field.jsx";
import { computerChange } from "./comment-request.js";
import { ConsentBox, consentKind, ownConsentKind } from "./consent-box.jsx";
import { DailyField, isDailyNumber } from "./daily-field.jsx";
import { SenderForm } from "./sender-form.jsx";
import { reasonText } from "./setup-text.js";
import { ACTION_LABEL, ACTION_PLACE, MODE_LABEL, STATE_LABEL, goToPlace, modeHelp, modeOptions, shortDate, waitText } from "./comment-texts.js";
import { tellCommentSettings } from "./use-comment-action.js";

const API_MODES = ["tap", "auto"];

function ModeField({ label, network, modes, value, onChange }) {
  return <Field label={label} hint={modeHelp(value, network.label)}>
    <MenuSelect className="cmt-account-select" label={label} value={value} options={modeOptions(modes)} onChange={onChange} />
  </Field>;
}

function NetworkForm({ network, sender, candidates = [], socialView = null, onConnectAccount, onSave, onCancel }) {
  const commentsToggleId = useId();
  const ownToggleId = useId();
  const defaultMode = network.mode || "copy";
  const [isConfirmed, setIsConfirmed] = useState(false);
  const [isOwnConfirmed, setIsOwnConfirmed] = useState(false);
  const [confirmError, setConfirmError] = useState("");
  const [handleError, setHandleError] = useState("");
  // Another account or another mode: what was ticked no longer says what is being allowed.
  const clearConfirm = () => { setIsConfirmed(false); setIsOwnConfirmed(false); setConfirmError(""); };
  const account = useAccountChoice(network, sender, candidates, () => { setHandleError(""); clearConfirm(); });
  const { handle } = account;
  const [commentsOn, setCommentsOn] = useState(network.isOn || !network.ownAnswersOn);
  const [dailyMax, setDailyMax] = useState(String(network.dailyMax));
  const [mode, setMode] = useState(defaultMode);
  const [ownAnswersOn, setOwnAnswersOn] = useState(Boolean(network.ownAnswersOn));
  const [ownMode, setOwnMode] = useState(network.ownMode || (network.ownModes?.includes("auto") && sender?.connected ? "auto" : "copy"));
  const [ownDailyMax, setOwnDailyMax] = useState(String(network.ownDailyMax || 20));
  const [dailyError, setDailyError] = useState("");
  const [ownDailyError, setOwnDailyError] = useState("");
  const [busy, setBusy] = useState(false);
  const isSameAccount = sameHandle(network.id, handle, network.handle);
  const goesPast = (value, saved, limit, wasOn) => limit != null && Number(value) > limit && (Number(value) > saved || !wasOn);
  const consentAt = { auto: network.autoConsentAt, browser: network.browserConfirmedAt, browserAuto: network.browserAutoConfirmedAt };
  const needsConfirm = commentsOn && Boolean(consentKind(mode)) && (network.mode !== mode || !consentAt[mode] || !isSameAccount || goesPast(dailyMax, network.dailyMax, network.consentLimit, network.isOn));
  const needsOwnConfirm = ownAnswersOn && Boolean(consentKind(ownMode)) && (network.ownMode !== ownMode || !network.ownConsentAt || !isSameAccount || goesPast(ownDailyMax, network.ownDailyMax, network.ownConsentLimit, network.ownAnswersOn));
  const submit = async (event) => {
    event.preventDefault();
    if ((commentsOn || ownAnswersOn) && !handle.trim()) return setHandleError(tr("comments.accountMissing"));
    if (commentsOn && !isDailyNumber(dailyMax)) return setDailyError(tr("comments.dailyWhole"));
    if (ownAnswersOn && !isDailyNumber(ownDailyMax)) return setOwnDailyError(tr("comments.dailyWhole"));
    if (needsConfirm && !isConfirmed) return setConfirmError(tr(mode === "auto" ? "comments.autoConsentRequired" : "comments.riskRequired"));
    if (needsOwnConfirm && !isOwnConfirmed) return setConfirmError(tr("comments.ownConsentRequired"));
    setBusy(true);
    try {
      const payload = {
        isOn: commentsOn, handle,
        ...(commentsOn ? { dailyMax: Number(dailyMax), mode } : {}),
        ...(network.ownModes?.length ? { ownAnswersOn, ownMode, ...(ownAnswersOn ? { ownDailyMax: Number(ownDailyMax) } : {}) } : {}),
        ...(needsConfirm ? { [mode === "auto" ? "confirmConsent" : "confirmRisk"]: true } : {}),
        ...(needsOwnConfirm ? { confirmOwnConsent: true } : {}),
      };
      if (await onSave(payload)) onCancel();
    } finally { setBusy(false); }
  };
  const canOpenSocial = Boolean(socialView && network.id !== "reddit");
  return <form className="cmt-form" noValidate onSubmit={submit}>
    <AccountField network={network} account={account} error={handleError} onConnect={onConnectAccount} socialAction={canOpenSocial && <Button size="sm" variant="ghost" onClick={() => window.dispatchEvent(new CustomEvent("noyau:navigate", { detail: { url: `/?view=${encodeURIComponent(socialView)}` } }))}>{tr("comments.addInSocial")}</Button>} />
    {network.ownModes?.length > 0 && <div className="cmt-consent">
      <Checkbox id={commentsToggleId} label={tr("comments.othersCommentsToggle")} checked={commentsOn} onChange={(event) => { setCommentsOn(event.target.checked); setConfirmError(""); }} />
      <label htmlFor={commentsToggleId}>{tr("comments.othersCommentsToggle")}</label>
    </div>}
    {commentsOn && <>
      {network.modes.length > 1 && <ModeField label={tr("comments.howSent")} network={network} modes={network.modes} value={mode} onChange={(value) => { setMode(value); setIsConfirmed(false); setConfirmError(""); }} />}
      {API_MODES.includes(mode) && (
        sender?.connected
          ? <p className="cmt-why">{tr("comments.senderConnectedAs", sender.handle, sender.title || sender.channelId)}</p>
          : <Banner tone="warning">{tr("comments.senderMissingHint")}</Banner>
      )}
      {consentKind(mode) && <ConsentBox network={network} kind={consentKind(mode)} asks={needsConfirm} checked={isConfirmed} onCheck={(next) => { setIsConfirmed(next); setConfirmError(""); }} error={needsConfirm && !isConfirmed ? confirmError : ""} />}
      <DailyField label={tr("comments.mostPerDay")} value={dailyMax} advice={network.adviceDailyMax} mostBySpacing={network.mostBySpacing} error={dailyError} onChange={(value) => { setDailyMax(value); setDailyError(""); }} />
    </>}
    {network.ownModes?.length > 0 && <div className="cmt-own-section">
      <div className="cmt-consent">
        <Checkbox id={ownToggleId} label={tr("comments.ownAnswersToggle")} checked={ownAnswersOn} onChange={(event) => { setOwnAnswersOn(event.target.checked); setConfirmError(""); }} />
        <label htmlFor={ownToggleId}>{tr("comments.ownAnswersToggle")}</label>
      </div>
      {ownAnswersOn && <>
        {network.ownModes.length > 1 && <ModeField label={tr("comments.ownModeLabel")} network={network} modes={network.ownModes} value={ownMode} onChange={(value) => { setOwnMode(value); setIsOwnConfirmed(false); setConfirmError(""); }} />}
        {(ownMode === "auto" || ownMode === "tap") && (
          sender?.connected
            ? <p className="cmt-why">{tr("comments.senderConnectedAs", sender.handle, sender.title || sender.accountId || sender.channelId)}</p>
            : <Banner tone="warning">{tr("comments.socialSenderMissingHint", network.label)}</Banner>
        )}
        {sender?.notTriedOnRealService && (ownMode === "auto" || ownMode === "tap") && <p className="cmt-why">{tr("comments.notTriedRealService")}</p>}
        {!network.isOwnOnComputer && <p className="cmt-why">{tr("comments.ownNotOnComputer", network.label)}</p>}
        {needsOwnConfirm && <ConsentBox network={network} kind={ownConsentKind(ownMode)} asks checked={isOwnConfirmed} onCheck={(next) => { setIsOwnConfirmed(next); setConfirmError(""); }} error={needsConfirm && !isConfirmed ? "" : confirmError} />}
        <DailyField label={tr("comments.ownMostPerDay")} value={ownDailyMax} advice={network.ownAdviceDailyMax} error={ownDailyError} onChange={(value) => { setOwnDailyMax(value); setOwnDailyError(""); }} />
      </>}
    </div>}
    <div className="cmt-actions"><Button type="submit" variant="primary" busy={busy}>{tr((network.isOn || network.ownAnswersOn) ? "common.save" : "comments.turnOn")}</Button><Button variant="ghost" onClick={onCancel}>{tr("common.cancel")}</Button></div>
  </form>;
}

function SenderSection({ networkId, label, sender, open, onToggle, onAction }) {
  const isYouTube = networkId === "youtube";
  const connectedAs = sender?.connected ? tr("comments.senderConnectedAs", sender.handle, sender.title || sender.accountId || sender.channelId) : "";
  return <div className="cmt-sender" data-testid={`${networkId}-sender`}>
    <SettingsRow label={isYouTube ? tr("comments.youtubeSender") : tr("comments.socialSender", label)} hint={connectedAs || (isYouTube ? tr("comments.youtubeSenderNote") : tr("comments.socialSenderHelp", label))}>
      {sender?.connected
        ? <Button size="sm" variant="ghost" onClick={() => onAction("DELETE", `/senders/${networkId}`)}>{tr("common.disconnect")}</Button>
        : <Button size="sm" onClick={() => onToggle(!open)}>{open ? tr("common.cancel") : tr("comments.connectSocial", label)}</Button>}
    </SettingsRow>
    {open && <SenderForm networkId={networkId} label={label} onSave={(body, showError) => onAction("PUT", `/senders/${networkId}`, body, { name: label, secrets: Object.values(body), showError })} onClose={() => onToggle(false)} />}
  </div>;
}

export function NetworksCard({ networks, lastRound = null, senders = {}, accountCandidates = {}, socialView = null, onAction, onAsk }) {
  const [editing, setEditing] = useState(null);
  const [connectOpen, setConnectOpen] = useState(null);
  // A form closes itself once saved: only that one, not the form opened meanwhile.
  const toggleConnect = (id, isOpen) => setConnectOpen((current) => (isOpen ? id : current === id ? null : current));
  const save = async (id, body) => { const isSaved = await onAction("PUT", `/networks/${id}`, body, { name: networks.find((network) => network.id === id)?.label || id }); tellCommentSettings(); return isSaved; };
  const hintOf = (network) => {
    if (!network.isOn && !network.ownAnswersOn) return "";
    if (network.blocked) return waitText(network.blocked);
    const own = network.setup?.kind === "others" ? network.setup.kinds?.own : null;
    const ownNote = own?.state === "todo" ? tr(own.code === "apiMissing" ? "comments.answersNotYet" : "comments.answersTodo") : "";
    const { setup } = network;
    const byHand = network.movedToHand ? tr("comments.redditByHand") : "";
    if (setup?.state === "todo") return [`${STATE_LABEL.todo} · ${reasonText(setup, { label: network.label, account: shownHandle(network.id, network.handle), mode: setup.kind === "own" ? network.ownMode : network.mode, seen: shownHandle(network.id, setup.seen || "") })}`, ownNote].filter(Boolean).join(" · ");
    const parts = [STATE_LABEL[network.setup?.state], tr("comments.fromAccount", network.handle)].filter(Boolean);
    if (network.isOn) {
      if (network.mode !== "copy") parts.push(MODE_LABEL[network.mode] || network.mode);
      parts.push(trCount(network.dailyMax, "comments.perDayOne", "comments.perDayMany"));
    }
    if (ownNote) parts.push(ownNote);
    else if (network.ownAnswersOn) {
      parts.push(`${tr("comments.ownAnswerBadge")} (${MODE_LABEL[network.ownMode] || network.ownMode}, ${tr("comments.perDayShort", network.ownDailyMax)})`);
    }
    if (byHand) parts.push(byHand);
    return parts.join(" · ");
  };
  // What the last round did there, or why it did nothing: the row's own button is what to do about it.
  const lastOf = (network) => {
    const report = lastRound?.networks?.[network.id];
    if (!report || (!network.isOn && !network.ownAnswersOn)) return "";
    const done = [report.sent && tr("comments.lastSent", report.sent), report.waiting && tr("comments.lastWaiting", report.waiting), report.refused && tr("comments.lastRefused", report.refused, report.refusal)].filter(Boolean);
    const isStuck = ["todo", "paused"].includes(network.setup?.state) || network.blocked;
    const why = report.note || (done.length || isStuck ? "" : lastRound.isInterrupted ? tr("comments.lastNotReached") : tr("comments.lastNothing"));
    const parts = [...done, why].filter(Boolean);
    return parts.length ? tr("comments.lastOn", parts.join(" · ")) : "";
  };
  // What a step does. A connection is typed in the form below; a setting is opened; the rest opens Noyau's window.
  const buttonOf = (network, action, kind) => {
    if (action === "connect") return { label: tr("comments.connectSocial", network.label), run: () => setConnectOpen(network.id) };
    if (!ACTION_LABEL[action]) return null;
    if (action === "byHand") return { label: ACTION_LABEL.byHand, run: () => save(network.id, { ownMode: "copy" }) };
    if (ACTION_PLACE[action]) return { label: ACTION_LABEL[action], run: () => goToPlace(action) };
    return { label: ACTION_LABEL[action], run: () => onAsk(action === "useComputer" ? { op: "settings", network, change: computerChange(kind) } : { op: "account", network, change: {} }) };
  };
  // What is missing comes first, for the comments then for the answers. The computer instead of a way that works is only an offer, beside it.
  const stepsOf = (network) => {
    const kinds = Object.entries(network.setup?.kinds || {}).map(([kind, step]) => ({ ...step, kind }));
    const needed = kinds.find((step) => step.state === "todo" && (step.action || step.alsoAction));
    const main = needed && (needed.action || needed.alsoAction);
    const offer = main !== "useComputer" && kinds.find((step) => [step.action, step.alsoAction].includes("useComputer"));
    return [main && buttonOf(network, main, needed.kind), offer && buttonOf(network, "useComputer", offer.kind)].filter(Boolean);
  };
  const youtube = networks.find((network) => network.id === "youtube");
  const showYoutubeSender = Boolean(senders.youtube?.connected || editing === "youtube" || connectOpen === "youtube" || (youtube?.isOn && (youtube.mode === "tap" || youtube.mode === "auto")) || (youtube?.ownAnswersOn && (youtube.ownMode === "tap" || youtube.ownMode === "auto")));
  const replySenders = ["instagram", "facebook", "threads", "tiktok"]
    .map((id) => networks.find((n) => n.id === id))
    .filter((network) => network && (senders[network.id]?.connected || editing === network.id || connectOpen === network.id || (network.ownAnswersOn && (network.ownMode === "tap" || network.ownMode === "auto"))));
  return <Card className="cmt-networks" title={tr("comments.networks")} description={tr("comments.networksIntro")} data-testid="comment-networks">
    {networks.map((network) => {
      const active = Boolean(network.isOn || network.ownAnswersOn);
      const steps = active && editing !== network.id ? stepsOf(network) : [];
      return <React.Fragment key={network.id}>
        <SettingsRow label={network.label} hint={lastOf(network) ? <>{hintOf(network)}<span className="cmt-last" data-testid={`comment-last-${network.id}`}>{lastOf(network)}</span></> : hintOf(network)}>
          {active && network.blocked && <Button size="sm" onClick={() => onAction("POST", `/networks/${network.id}/resume`)}>{tr("common.resume")}</Button>}
          {steps.map((step) => <Button key={step.label} className="cmt-step" size="sm" onClick={step.run}>{step.label}</Button>)}
          {active && editing !== network.id && <Button size="sm" variant="ghost" aria-label={tr("comments.editNetwork", network.label)} onClick={() => setEditing(network.id)}>{tr("common.edit")}</Button>}
          <Switch label={network.label} checked={active || editing === network.id} onChange={(isOn) => {
            if (isOn) return setEditing(network.id);
            setEditing(null);
            return active ? save(network.id, { isOn: false, ...(network.ownModes?.length ? { ownAnswersOn: false } : {}) }) : null;
          }} />
        </SettingsRow>
        {editing === network.id && <NetworkForm network={network} sender={senders[network.id]} candidates={accountCandidates?.[network.id] || []} socialView={socialView} onConnectAccount={() => onAsk({ op: "account", network, change: {} })} onSave={(body) => save(network.id, body)} onCancel={() => { setEditing((current) => (current === network.id ? null : current)); setConnectOpen((open) => (open === network.id ? null : open)); }} />}
      </React.Fragment>;
    })}
    {showYoutubeSender && <SenderSection networkId="youtube" label={youtube?.label || ""} sender={senders.youtube} open={connectOpen === "youtube"} onToggle={(isOpen) => toggleConnect("youtube", isOpen)} onAction={onAction} />}
    {replySenders.map((network) => <SenderSection key={network.id} networkId={network.id} label={network.label} sender={senders[network.id]} open={connectOpen === network.id} onToggle={(isOpen) => toggleConnect(network.id, isOpen)} onAction={onAction} />)}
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
  const closeRules = (saved) => setEditing((current) => (current === saved ? null : current));
  return <Card title={tr("comments.subreddits")} description={tr("comments.subredditsHelp")} data-testid="comment-communities">
    {communities.map((community) => <React.Fragment key={community.name}>
      <SettingsRow label={`r/${community.name}`} hint={communityHint(community)}>
        {editing !== community.name && <Button size="sm" onClick={() => edit(community.name)}>{tr("comments.pasteRules")}</Button>}
        <Button size="sm" variant="ghost" aria-label={tr("comments.removeSubreddit", community.name)} onClick={() => onAction("DELETE", `/communities/${community.name}`)}>{tr("common.remove")}</Button>
      </SettingsRow>
      {editing === community.name && <form className="cmt-form" onSubmit={async (event) => { event.preventDefault(); if (await onAction("PUT", `/communities/${community.name}`, { rules }, { name: `r/${community.name}` })) closeRules(community.name); }}>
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
