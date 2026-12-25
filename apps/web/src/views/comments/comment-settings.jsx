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
import { BROWSER_AUTO_RISK, MODE_LABEL, shortDate, waitText } from "./comment-texts.js";

const sameHandle = (a, b) => String(a || "").trim().replace(/^@/, "").toLowerCase() === String(b || "").trim().replace(/^@/, "").toLowerCase();

function NetworkForm({ network, onSave, onCancel }) {
  const riskId = useId();
  const [handle, setHandle] = useState(network.handle);
  const [dailyMax, setDailyMax] = useState(String(network.dailyMax));
  const [mode, setMode] = useState(network.mode || "copy");
  const [confirmRisk, setConfirmRisk] = useState(false);
  const [handleError, setHandleError] = useState("");
  const [dailyError, setDailyError] = useState("");
  const [riskError, setRiskError] = useState("");
  const [busy, setBusy] = useState(false);
  const needsRiskConfirm = mode === "browserAuto" && (network.mode !== "browserAuto" || !network.browserAutoConfirmedAt || !sameHandle(handle, network.handle));
  const submit = async (event) => {
    event.preventDefault();
    if (!handle.trim()) return setHandleError(tr("comments.accountMissing"));
    const parsedMax = Number(dailyMax);
    if (!Number.isInteger(parsedMax) || parsedMax < 1 || parsedMax > network.highestDailyMax) return setDailyError(tr("comments.dailyRange", network.highestDailyMax));
    if (needsRiskConfirm && !confirmRisk) return setRiskError(tr("comments.riskRequired"));
    setBusy(true);
    try {
      const payload = { isOn: true, handle, dailyMax: parsedMax, mode, ...(mode === "browserAuto" ? { confirmRisk: true } : {}) };
      if (await onSave(payload)) onCancel();
    } finally { setBusy(false); }
  };
  return <form className="cmt-form" onSubmit={submit}>
    <Field label={tr("comments.accountOn", network.label)} hint={tr("comments.accountHint")} error={handleError}><TextInput value={handle} autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(event) => { setHandle(event.target.value); setHandleError(""); }} /></Field>
    {network.modes.length > 1 && <div className="cmt-daily"><span className="nyp-field-label">{tr("comments.howSent")}</span>
      <Segmented label={tr("comments.howSent")} value={mode} onChange={(value) => { setMode(value); setConfirmRisk(false); setRiskError(""); }} options={network.modes.map((id) => ({ value: id, label: MODE_LABEL[id] || id }))} /></div>}
    {mode === "browserAuto" && <>
      <Banner tone="warning" title={tr("comments.browserAutoRiskTitle")}>{BROWSER_AUTO_RISK[network.id]}</Banner>
      {needsRiskConfirm && <div className="cmt-consent">
        <Checkbox id={riskId} label={tr("comments.confirmRisk")} checked={confirmRisk} onChange={(event) => { setConfirmRisk(event.target.checked); setRiskError(""); }} />
        <label htmlFor={riskId}>{tr("comments.confirmRisk")}</label>
      </div>}
      {riskError && <p className="cmt-error" role="alert">{riskError}</p>}
    </>}
    <Field label={tr("comments.mostPerDay")} hint={tr("comments.ceilingHint", network.highestDailyMax)} error={dailyError}>
      <TextInput type="number" inputMode="numeric" min={1} max={network.highestDailyMax} step={1} value={dailyMax} onChange={(event) => { setDailyMax(event.target.value); setDailyError(""); }} />
    </Field>
    <div className="cmt-actions"><Button type="submit" variant="primary" busy={busy}>{tr(network.isOn ? "common.save" : "comments.turnOn")}</Button><Button variant="ghost" onClick={onCancel}>{tr("common.cancel")}</Button></div>
  </form>;
}

export function NetworksCard({ networks, onAction }) {
  const [editing, setEditing] = useState(null);
  const save = (id, body) => onAction("PUT", `/networks/${id}`, body);
  const hintOf = (network) => {
    if (!network.isOn) return "";
    if (network.blocked) return waitText(network.blocked);
    const parts = [tr("comments.fromAccount", network.handle)];
    if (network.mode === "browserAuto") parts.push(MODE_LABEL.browserAuto);
    parts.push(trCount(network.dailyMax, "comments.perDayOne", "comments.perDayMany"));
    return parts.join(" · ");
  };
  return <Card title={tr("comments.networks")} description={tr("comments.networksHelp")} data-testid="comment-networks">
    {networks.map((network) => <React.Fragment key={network.id}>
      <SettingsRow label={network.label} hint={hintOf(network)}>
        {network.isOn && network.blocked && <Button size="sm" onClick={() => onAction("POST", `/networks/${network.id}/resume`)}>{tr("common.resume")}</Button>}
        {network.isOn && editing !== network.id && <Button size="sm" variant="ghost" aria-label={tr("comments.editNetwork", network.label)} onClick={() => setEditing(network.id)}>{tr("common.edit")}</Button>}
        <Switch label={network.label} checked={network.isOn || editing === network.id} onChange={(isOn) => {
          if (isOn) return setEditing(network.id);
          setEditing(null);
          return network.isOn ? save(network.id, { isOn: false }) : null;
        }} />
      </SettingsRow>
      {editing === network.id && <NetworkForm network={network} onSave={(body) => save(network.id, body)} onCancel={() => setEditing(null)} />}
    </React.Fragment>)}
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
