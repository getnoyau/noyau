// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { Copy } from "../exposure-panel.jsx";
import { tr, trKey } from "../i18n.js";
import { cancelledByUser } from "../passkeys/passkey-client.js";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { Card } from "../ui/card.jsx";
import { Chip } from "../ui/chip.jsx";
import { Field, TextInput } from "../ui/field.jsx";
import { AdminSkeleton } from "./admin-skeleton.jsx";
import { friendlyError } from "./friendly-error.js";
import "./easy-address-panel.css";

const BASE = "/api/easy-address";
const POLL_MS = 1500;
const post = (body = {}) => ({ method: "POST", body: JSON.stringify(body) });
const WORDS = {
  enable: { password: trKey("easy.confirmEnable"), passkey: trKey("easy.enableWithPasskey") },
  disable: { password: trKey("easy.turnOff"), passkey: trKey("easy.turnOffWithPasskey") },
};

/** Password or passkey, asked again before the computer opens its own window. */
function Confirm({ api, action, methods, onConfirm, onCancel }) {
  const [password, setPassword] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async (proof) => {
    setIsBusy(true); setError("");
    try { await onConfirm(proof); } catch (failure) { setError(friendlyError(failure, tr)); setIsBusy(false); }
  };
  const withPasskey = async () => {
    setIsBusy(true); setError("");
    try {
      const prepared = await api(`${BASE}/confirm/options`, post());
      const { startAuthentication } = await import("@simplewebauthn/browser");
      const response = await startAuthentication({ optionsJSON: prepared.options });
      await send({ passkey: { challengeId: prepared.challengeId, response } });
    } catch (failure) { if (!cancelledByUser(failure)) setError(friendlyError(failure, tr)); setIsBusy(false); }
  };
  return <form className="nyez-form" onSubmit={(event) => { event.preventDefault(); if (password) void send({ password }); }}>
    {methods.password && <Field label={tr("admin.confirmPassword")} error={error}><TextInput type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} autoFocus /></Field>}
    {error && !methods.password && <Banner tone="error">{error}</Banner>}
    {!methods.password && !methods.passkeys && <p>{tr("admin.accountHasNeitherPasswordNor")}</p>}
    <div className="nyez-actions">
      {methods.password && <Button type="submit" variant="primary" busy={isBusy}>{tr(WORDS[action].password)}</Button>}
      {methods.passkeys > 0 && <Button variant={methods.password ? "secondary" : "primary"} disabled={isBusy} onClick={withPasskey}>{tr(WORDS[action].passkey)}</Button>}
      <Button variant="ghost" disabled={isBusy} onClick={onCancel}>{tr("common.cancel")}</Button>
    </div>
  </form>;
}

export default function EasyAddressPanel({ api }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState("");
  const [preview, setPreview] = useState(null);
  const load = useCallback(() => api(BASE).then((data) => { setView(data); setError(""); }, (failure) => setError(friendlyError(failure, tr))), [api]);
  useEffect(() => { void load(); }, [load]);
  const isRunning = Boolean(view?.job?.isRunning);
  useEffect(() => {
    if (!isRunning) return undefined;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [isRunning, load]);

  if (!view) return <Card className="nyadm-card" title={tr("easy.title")}>
    <div className="nyez-body">{error ? <Banner tone="error" title={tr("easy.unavailable")} action={<Button onClick={load}>{tr("easy.retry")}</Button>}>{error}</Banner> : <AdminSkeleton kind="rows" count={1} />}</div>
  </Card>;

  const { state, job } = view;
  const isOff = state === "off";
  if (isOff && view.isOffered === false) return null;
  const ask = async (action) => {
    setAsking(action); setPreview(null); setError("");
    if (action !== "enable") return;
    try { setPreview(await api(`${BASE}/preview`, post())); } catch (failure) { setAsking(""); setError(friendlyError(failure, tr)); }
  };
  const confirm = async (proof) => { setView(await api(`${BASE}/${asking}`, post({ ...proof, name: preview?.name }))); setAsking(""); };
  const cancel = () => { setAsking(""); setPreview(null); };

  const canChange = view.canAsk && !view.unsupported && !isRunning && !asking;
  const actions = canChange && <>
    {state === "partial" && <Button variant="primary" onClick={() => ask("enable")}>{tr("easy.repair")}</Button>}
    {isOff ? <Button variant="primary" onClick={() => ask("enable")}>{tr("easy.setUp")}</Button> : <Button onClick={() => ask("disable")}>{tr("easy.turnOff")}</Button>}
  </>;
  const title = <span className="nyez-title">{tr("easy.title")}{state === "active" && <Chip tone="success">{tr("common.active")}</Chip>}{state === "partial" && <Chip tone="warning">{tr("easy.partial")}</Chip>}</span>;
  const command = state === "partial" ? view.repairCommand : view.command;

  let body;
  if (isRunning) body = <Banner title={tr("easy.answerWindow")}>{tr("easy.answerWindowHint")}</Banner>;
  else if (asking === "enable" && !preview) body = <p role="status">{tr("easy.reading")}</p>;
  else if (asking === "enable" && preview.blocked) body = <Banner tone="warning" action={<Button onClick={cancel}>{tr("common.close")}</Button>}>{preview.blocked}</Banner>;
  else if (asking) body = <>
    {asking === "enable" ? <>
      <p className="nyez-strong">{tr("easy.willOpen", preview.name)}</p>
      <ul className="nyez-list">{preview.changes.map((change) => <li key={change}>{change}</li>)}</ul>
      {preview.warnings.map((warning) => <Banner key={warning} tone="warning">{warning}</Banner>)}
      <p>{tr("easy.passwordWindow")}</p>
    </> : <p>{tr("easy.willTurnOff")}</p>}
    <Confirm api={api} action={asking} methods={view.confirm || {}} onConfirm={confirm} onCancel={cancel} />
  </>;
  else body = <>
    {error && <Banner tone="error">{error}</Banner>}
    {job?.error && <Banner tone="error" title={tr("easy.failed")}>{job.error}</Banner>}
    {view.unsupported && isOff && <p>{view.unsupported}</p>}
    {!isOff && <Copy>{view.url}</Copy>}
    {(view.reasons || []).map((reason) => <Banner key={reason} tone="warning">{reason}</Banner>)}
    {!job?.error && (job?.notes || []).map((note) => <Banner key={note}>{note}</Banner>)}
    {!isOff && job?.action === "enable" && !job.error && <p>{tr("easy.restartBrowsers")}</p>}
    {!isOff && <p>{tr(view.isLocalOnly ? "easy.windowsOnly" : view.isOpenToNetwork ? "easy.otherDevices" : "easy.onlyThisComputer")}</p>}
    {!view.unsupported && !view.canAsk && <><p>{view.isHere ? tr("easy.useCommand") : tr("easy.notHere")}</p><Copy>{command}</Copy></>}
  </>;
  // Off and ready: the header says it all.
  const isBare = !isRunning && !asking && isOff && !error && !job?.error && !view.unsupported && view.canAsk;
  return <Card className="nyadm-card nyez" data-testid="easy-address" data-state={state} title={title} description={tr(isOff ? "easy.lead" : state === "partial" ? "easy.leadPartial" : "easy.leadActive")} actions={actions || null}>
    {!isBare && <div className="nyez-body">{body}</div>}
  </Card>;
}
