// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { LOCALE, tr, trKey } from "../i18n.js";
import { Copy } from "../exposure-panel.jsx";
import { formatKb } from "../format-kb.js";
import { MenuSelect } from "../shell/menu-select.jsx";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { Card } from "../ui/card.jsx";
import { Field, TextInput } from "../ui/field.jsx";
import { Segmented } from "../ui/segmented.jsx";
import { SettingsRow } from "../ui/settings-row.jsx";
import { Switch } from "../ui/switch.jsx";
import { Takeover } from "./peer-takeover.jsx";
import "./backup-panel.css";
import "./peer-panel.css";

const ROLES = { keep: trKey("peer.role.keep"), takeover: trKey("peer.role.takeover") };
const ALERTS = [[1, trKey("peer.alert.hour")], [6, trKey("peer.alert.sixHours")], [24, trKey("peer.alert.day")], [168, trKey("peer.alert.week")]];
const STOPPED = { revoked: trKey("peer.stopped.revoked"), superseded: trKey("peer.stopped.superseded") };
// Failures after which the keeper may simply have moved.
const MOVED = new Set(["unreachable", "certificate-changed"]);
const grouped = (digits) => `${digits.slice(0, 3)} ${digits.slice(3)}`;
const GB = 1024 ** 3;
const date = (value) => (value ? new Date(value).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" }) : tr("backup.never"));
const size = (bytes) => formatKb(Math.ceil(Number(bytes || 0) / 1024));

function Problem({ text }) {
  return text ? <p className="ny-backup-error" role="alert">{text}</p> : null;
}

function Twice({ label, confirm, busy, onConfirm }) {
  const [asked, setAsked] = useState(false);
  return <Button size="sm" variant={asked ? "danger" : "ghost"} busy={busy} onClick={() => { if (asked) onConfirm(); setAsked(!asked); }} onBlur={() => setAsked(false)}>{asked ? confirm : label}</Button>;
}

/** Half of the code, at its place in the whole: the other half stays blank here. */
function HalfCode({ mine, position }) {
  return <p className="ny-peer-code">{position === "first" ? `${grouped(mine)} ··· ···` : `··· ··· ${grouped(mine)}`}</p>;
}

/** Half of the code is shown here; the other half is read on the other screen and typed. */
function Code({ mine, position, label, busy, onSubmit }) {
  const [digits, setDigits] = useState("");
  return <form className="ny-peer-step" onSubmit={(event) => { event.preventDefault(); onSubmit(digits); }}>
    <HalfCode mine={mine} position={position} />
    <Field label={label} hint={tr("peer.code.hint")}>
      <TextInput value={digits} onChange={(event) => setDigits(event.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="off" required />
    </Field>
    <div className="ny-backup-actions"><Button variant="primary" type="submit" busy={busy} disabled={digits.length !== 6}>{tr("peer.code.confirm")}</Button></div>
  </form>;
}

// The source: find the other machine, choose what it may do, compare the code, keep the recovery key.
function Send({ status, act, busy, onClose }) {
  const { pairing } = status;
  const [address, setAddress] = useState("");
  const [role, setRole] = useState("keep");
  const [consent, setConsent] = useState(false);
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState([]);
  const step = pairing?.state || "none";
  useEffect(() => { if (step === "none" || step === "refused") void act("discover", "/discover").then((value) => setFound(value?.found || [])); }, []);
  const cancel = () => void act("cancel", "/pair", { method: "DELETE" }).then(onClose);
  return <Card className="ny-backup-card" title={tr("peer.send.title")} description={tr("peer.send.description")}
    actions={<Button variant="ghost" size="sm" onClick={cancel}>{tr("common.cancel")}</Button>}>
    <div className="ny-backup-body">
      {step === "refused" && <Banner tone="error" title={tr("peer.refused.title")}>{tr("peer.refused.body")}</Banner>}
      {(step === "none" || step === "refused") && <form className="ny-peer-step" onSubmit={(event) => { event.preventDefault(); void act("start", "/pair/start", { body: { address, role, consent } }); }}>
        {found.length > 0 && <ul className="ny-backup-versions" aria-label={tr("peer.found")}>
          {found.map((item) => <li key={item.address}><button type="button" aria-pressed={item.address === address} onClick={() => setAddress(item.address)}>{`${item.name} · ${item.address}`}</button></li>)}
        </ul>}
        <Field label={tr("peer.address")} hint={tr("peer.address.hint")}>
          <TextInput value={address} onChange={(event) => setAddress(event.target.value)} required spellCheck={false} autoCapitalize="off" inputMode="url" />
        </Field>
        <Segmented label={tr("peer.role")} value={role} onChange={(value) => { setRole(value); setConsent(false); }} options={Object.entries(ROLES).map(([value, label]) => ({ value, label: tr(label) }))} />
        {role === "keep" ? <p className="ny-peer-note">{tr("peer.role.keep.hint")}</p> : <>
          <Banner tone="warning" title={tr("peer.consent.title")}>{tr("peer.consent.body")}</Banner>
          <SettingsRow className="ny-backup-row" label={tr("peer.consent.agree")}>
            <Switch label={tr("peer.consent.agree")} checked={consent} onChange={setConsent} />
          </SettingsRow>
        </>}
        <p className="ny-peer-note">{tr("peer.signIns")}</p>
        <div className="ny-backup-actions"><Button variant="primary" type="submit" busy={busy === "start"} disabled={role === "takeover" && !consent}>{tr("peer.send.start")}</Button></div>
      </form>}
      {step === "code" && <Code mine={pairing.code} position="first" label={tr("peer.code.label", pairing.name)} busy={busy === "confirm"} onSubmit={(digits) => void act("confirm", "/pair/confirm", { body: { digits } })} />}
      {step === "waiting" && <><HalfCode mine={pairing.code} position="first" /><p role="status">{tr("peer.waiting", pairing.name)}</p></>}
      {step === "key" && <form className="ny-peer-step" onSubmit={(event) => { event.preventDefault(); void act("activate", "/pair/activate", { body: { confirmation: typed } }).then((value) => { if (value) onClose(); }); }}>
        <Banner tone="warning" title={tr("peer.key.check.title")}>{tr("peer.key.check.body", pairing.name)}</Banner>
        <p>{tr("peer.key.keep")}</p>
        <Copy block>{pairing.recoveryKey}</Copy>
        <Field label={tr("backup.key.typeGroup", pairing.askGroup)}>
          <TextInput value={typed} onChange={(event) => setTyped(event.target.value)} maxLength={4} required spellCheck={false} autoCapitalize="characters" autoComplete="off" />
        </Field>
        <div className="ny-backup-actions"><Button variant="primary" type="submit" busy={busy === "activate"}>{tr("peer.key.turnOn")}</Button></div>
      </form>}
    </div>
  </Card>;
}

// The keeper: open a short window, check who asks, type their half of the code.
function Receive({ status, act, busy, onClose }) {
  const { window: open, addresses, receiving } = status;
  const [folder, setFolder] = useState("");
  const [quota, setQuota] = useState("");
  const request = open.request;
  const cancel = () => void act("close", "/window", { method: "DELETE" }).then(onClose);
  return <Card className="ny-backup-card" title={tr("peer.receive.title")} description={tr("peer.receive.description")}
    actions={<Button variant="ghost" size="sm" onClick={cancel}>{tr("common.cancel")}</Button>}>
    <div className="ny-backup-body">
      {!receiving && <Banner tone="warning" title={tr("peer.unreachable.title")}>{tr("peer.unreachable.body")}</Banner>}
      {!open.open && open.refused && <Banner tone="error" title={tr("peer.refused.title")}>{tr("peer.refused.body")}</Banner>}
      {!open.open && <form className="ny-peer-step" onSubmit={(event) => { event.preventDefault(); void act("open", "/window", { body: { folder, quotaBytes: quota ? Math.round(Number(quota) * GB) : 0 } }); }}>
        <Field label={tr("peer.folder")} hint={tr("peer.folder.hint")}><TextInput value={folder} onChange={(event) => setFolder(event.target.value)} spellCheck={false} autoCapitalize="off" /></Field>
        <Field label={tr("peer.quota")} hint={tr("peer.quota.hint")}><TextInput value={quota} onChange={(event) => setQuota(event.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" /></Field>
        <div className="ny-backup-actions"><Button variant="primary" type="submit" busy={busy === "open"} disabled={!receiving}>{tr("peer.receive.open")}</Button></div>
      </form>}
      {open.open && !request && <>
        <p role="status">{tr("peer.receive.waiting", date(open.expiresAt))}</p>
        {addresses.map((item) => <Copy key={item} block>{item}</Copy>)}
        <p className="ny-peer-note">{tr("peer.receive.room", size(open.quotaBytes))}</p>
      </>}
      {request && <>
        <p>{tr(request.role === "takeover" ? "peer.request.takeover" : "peer.request.keep", request.name)}</p>
        {request.role === "takeover" && <Banner tone="warning" title={tr("peer.holds.title")}>{tr("peer.holds.body", request.name)}</Banner>}
        {request.confirmed ? <><HalfCode mine={request.code} position="last" /><p role="status">{tr("peer.waiting", request.name)}</p></>
          : <Code mine={request.code} position="last" label={tr("peer.code.label", request.name)} busy={busy === "accept"} onSubmit={(digits) => void act("accept", "/window/confirm", { body: { pairingId: request.id, digits } })} />}
      </>}
    </div>
  </Card>;
}

/** The keeper moved and was not found: the owner says where it is. Same pinned key, no new pairing. */
function NewAddress({ path, name, act, busy }) {
  const [address, setAddress] = useState("");
  return <form className="ny-peer-step" onSubmit={(event) => { event.preventDefault(); void act(name, path, { method: "PUT", body: { address } }); }}>
    <Field label={tr("peer.address.new")} hint={tr("peer.address.hint")}>
      <TextInput value={address} onChange={(event) => setAddress(event.target.value)} required spellCheck={false} autoCapitalize="off" inputMode="url" />
    </Field>
    <div className="ny-backup-actions"><Button size="sm" type="submit" busy={busy === name}>{tr("peer.address.use")}</Button></div>
  </form>;
}

/** Past this many, a list shows one line a machine, opened on demand. */
const COMPACT_OVER = 3;

/** One machine of a list: its name, its state and, when the list is long, a line that opens the rest. */
function Machine({ name, badge, level, summary, compact, children }) {
  const [open, setOpen] = useState(false);
  const head = <><strong>{name}</strong>{compact && <span className="ny-peer-when">{summary}</span>}<span className={`nyadm-badge ${level}`}>{badge}</span></>;
  return <li className="ny-peer-item">
    {compact ? <button type="button" className="ny-peer-head ny-peer-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{head}</button>
      : <div className="ny-peer-head">{head}</div>}
    {(!compact || open) && children}
  </li>;
}

function Destination({ item, status, compact, act, busy }) {
  const running = Boolean(item.progress);
  const taken = running || item.queued;
  const [label, level] = running ? [tr("backup.state.running"), ""] : item.queued ? [tr("peer.state.queued"), ""] : item.stopped ? [tr("peer.state.stopped"), "danger"] : item.paused ? [tr("peer.state.paused"), ""]
    : item.lastError ? [tr("backup.state.failed"), "danger"] : !item.last ? [tr("backup.state.none"), ""]
      : item.last.status === "complete" ? [tr("backup.state.complete"), "ok"] : [tr("backup.state.incomplete"), "danger"];
  const path = `/destinations/${item.id}`;
  return <Machine name={item.name} badge={label} level={level} summary={date(item.lastGoodAt)} compact={compact}>
    {item.groupNeeds === "update" && <p className="ny-peer-note">{tr("peer.group.update")}</p>}
    {item.stopped ? <Banner tone="error" title={tr("peer.state.stopped")}>{tr(STOPPED[item.stopped])}</Banner>
      : item.lastError && <Banner tone="error" title={tr("backup.failed.title")}>{item.lastError.code === "certificate-changed" ? tr("peer.error.otherMachine") : item.lastError.message}</Banner>}
    {item.stale && (!item.lastError && item.last?.status === "incomplete"
      ? <Banner tone="error" title={tr("peer.incomplete.title")}>{tr("peer.incomplete.body", item.last.failed)}</Banner>
      : <Banner tone="error" title={tr("backup.stale.title")}>{tr("backup.stale.body", date(item.lastGoodAt))}</Banner>)}
    {status.waiting === "memory" && !running && !item.paused && !item.stopped && <p className="ny-peer-note" role="status">{tr("peer.waiting.memory")}</p>}
    <dl className="ny-backup-facts">
      <div><dt>{tr("peer.role")}</dt><dd>{tr(ROLES[item.role])}</dd></div>
      <div><dt>{tr("backup.lastComplete")}</dt><dd>{date(item.lastGoodAt)}{item.last ? ` · ${size(item.last.bytes)}` : ""}</dd></div>
    </dl>
    {running && <p className="ny-backup-progress" role="status">{tr("backup.progress", item.progress.done, item.progress.total)}</p>}
    {item.last?.failedItems?.length > 0 && <details className="ny-backup-list"><summary>{tr("backup.failedItems", item.last.failedItems.length)}</summary>
      <ul>{item.last.failedItems.map((entry, index) => <li key={index}><span>{entry.p || entry.path}</span><small>{entry.reason}</small></li>)}</ul></details>}
    {!item.stopped && MOVED.has(item.lastError?.code) && <NewAddress path={path} name={`address${item.id}`} act={act} busy={busy} />}
    <SettingsRow className="ny-backup-row" label={tr("peer.alert")}>
      <MenuSelect className="ny-backup-select" label={tr("peer.alert")} value={String(item.alertHours)} options={ALERTS.map(([value, label]) => ({ value: String(value), label: tr(label) }))} onChange={(value) => void act(`alert${item.id}`, path, { method: "PUT", body: { alertHours: Number(value) } })} />
    </SettingsRow>
    <div className="ny-backup-actions">
      <Twice label={tr("peer.unpair")} confirm={tr("peer.unpair.confirm")} busy={busy === `unpair${item.id}`} onConfirm={() => void act(`unpair${item.id}`, path, { method: "DELETE" })} />
      {!item.stopped && <>
        <Button size="sm" variant="ghost" busy={busy === `pause${item.id}`} onClick={() => void act(`pause${item.id}`, path, { method: "PUT", body: { paused: !item.paused } })}>{tr(item.paused ? "peer.resume" : "peer.pause")}</Button>
        <Button size="sm" variant="ghost" disabled={taken} onClick={() => void act(`check${item.id}`, `${path}/run`, { body: { complete: true } })}>{tr("peer.check")}</Button>
        <Button size="sm" busy={running || busy === `run${item.id}`} disabled={taken} onClick={() => void act(`run${item.id}`, `${path}/run`, { body: {} })}>{tr("peer.copyNow")}</Button>
      </>}
    </div>
  </Machine>;
}

/** How much this machine lets one copy take. */
function Room({ item, path, act, busy }) {
  const [gigabytes, setGigabytes] = useState(String(Math.round(item.quotaBytes / GB * 10) / 10));
  const name = `room${item.id}`;
  return <form className="ny-peer-step" onSubmit={(event) => { event.preventDefault(); void act(name, path, { method: "PUT", body: { quotaBytes: Math.round(Number(gigabytes) * GB) } }); }}>
    <Field label={tr("peer.quota")}><TextInput value={gigabytes} onChange={(event) => setGigabytes(event.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" required /></Field>
    <div className="ny-backup-actions"><Button size="sm" type="submit" busy={busy === name} disabled={!Number(gigabytes)}>{tr("peer.received.resize")}</Button></div>
  </form>;
}

function Received({ item, compact, act, busy }) {
  const path = `/received/${item.id}`;
  return <Machine name={item.sourceName} badge={item.revoked ? tr("peer.received.revoked") : tr(ROLES[item.role])} level={item.revoked ? "danger" : ""} summary={date(item.lastWriteAt)} compact={compact}>
    <dl className="ny-backup-facts">
      <div><dt>{tr("peer.received.last")}</dt><dd>{date(item.lastWriteAt)}</dd></div>
      <div><dt>{tr("peer.received.size")}</dt><dd>{item.bytes === null ? tr("peer.received.missing") : tr("peer.received.of", size(item.bytes), size(item.quotaBytes))}</dd></div>
      <div><dt>{tr("peer.folder")}</dt><dd><code>{item.folder}</code></dd></div>
    </dl>
    {!item.revoked && <Room item={item} path={path} act={act} busy={busy} />}
    <div className="ny-backup-actions">
      <Twice label={tr("peer.received.delete")} confirm={tr("peer.received.delete.confirm")} busy={busy === `delete${item.id}`} onConfirm={() => void act(`delete${item.id}`, path, { method: "DELETE" })} />
      {!item.revoked && <Twice label={tr("peer.unpair")} confirm={tr("peer.unpair.confirm")} busy={busy === `revoke${item.id}`} onConfirm={() => void act(`revoke${item.id}`, `${path}/revoke`, { body: {} })} />}
    </div>
  </Machine>;
}

/** Those that need a look come first. */
const troubled = (item) => Number(Boolean(item.stopped || item.lastError || item.stale));

export default function PeerPanel({ api }) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [flow, setFlow] = useState("");
  const load = useCallback(() => api("/api/peers").then((value) => { if (value?.destinations) setStatus(value); }, (failure) => setError(failure.message)), [api]);
  const act = useCallback(async (name, path, { method, body } = {}) => {
    setBusy(name);
    setError("");
    try {
      const value = await api(`/api/peers${path}`, method || body ? { method: method || "POST", ...(body ? { body: JSON.stringify(body) } : {}) } : undefined);
      if (value?.destinations) setStatus(value);
      return value;
    } catch (failure) { setError(failure.message); void load(); return null; }
    finally { setBusy(""); }
  }, [api, load]);
  // A first copy starts on its own, just after the pairing: the screen waits for it too.
  const pending = status?.destinations.some((item) => !item.last && !item.lastError && !item.paused && !item.stopped);
  const live = Boolean(status?.destinations.some((item) => item.progress || item.queued)) || Boolean(flow) || Boolean(pending);
  // Later copies happen in the background.
  const watched = Boolean(status?.destinations.length || status?.received.length || status?.standby || status?.auto);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!live && !watched) return undefined;
    const timer = setInterval(load, live ? 1500 : 15_000);
    return () => clearInterval(timer);
  }, [live, watched, load]);

  // A failed first load still shows the card: a missing card says nothing.
  if (!status) return !error ? null : <Card className="ny-backup-card" title={tr("peer.title")} description={tr("peer.description")}>
    <div className="ny-backup-body">
      <Problem text={error} />
      <div className="ny-backup-actions"><Button onClick={() => { setError(""); void load(); }}>{tr("common.retry")}</Button></div>
    </div>
  </Card>;
  const close = () => { setFlow(""); setError(""); void load(); };
  return <>
    {!flow && <Takeover status={status} act={act} busy={busy} />}
    {flow === "send" ? <Send status={status} act={act} busy={busy} onClose={close} />
      : flow === "receive" ? <Receive status={status} act={act} busy={busy} onClose={close} />
        : <Card className="ny-backup-card" title={tr("peer.title")} description={tr("peer.description")}>
          <div className="ny-backup-body">
            {status.destinations.length > 0 && <><h4 className="ny-peer-subtitle">{tr("peer.sent")}</h4>
              <ul className="ny-peer-list">{[...status.destinations].sort((a, b) => troubled(b) - troubled(a)).map((item) => <Destination key={item.id} item={item} status={status} compact={status.destinations.length > COMPACT_OVER} act={act} busy={busy} />)}</ul></>}
            {status.received.length > 0 && <><h4 className="ny-peer-subtitle">{tr("peer.received")}</h4>
              <ul className="ny-peer-list">{status.received.map((item) => <Received key={item.id} item={item} compact={status.received.length > COMPACT_OVER} act={act} busy={busy} />)}</ul></>}
            <div className="ny-backup-actions ny-backup-main">
              <Button onClick={() => setFlow("receive")}>{tr("peer.receive.action")}</Button>
              <Button onClick={() => setFlow("send")}>{tr("peer.send.action")}</Button>
            </div>
          </div>
        </Card>}
    <Problem text={error} />
  </>;
}
