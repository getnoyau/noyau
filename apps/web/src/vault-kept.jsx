// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import "./vault-kept.css";
import { noyauConfirm } from "./dialog-host.jsx";
import { LOCALE, tr, trKey } from "./i18n.js";
import { Banner } from "./ui/banner.jsx";
import { Button } from "./ui/button.jsx";
import { Modal } from "./ui/modal.jsx";

const REVEAL_MS = 30_000;
const FIELD_LABELS = { service: trKey("common.service"), username: trKey("common.login"), url: trKey("common.url"), notes: trKey("common.notes") };
const CHANGES = { update: trKey("vault.keptByEdit"), import: trKey("vault.keptByImport"), restore: trKey("vault.keptByRestore") };

const day = (value) => new Date(value).toLocaleDateString(LOCALE, { day: "numeric", month: "long" });
const moment = (value) => new Date(value).toLocaleString(LOCALE, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

/** Deleted entries, one line each, from the kept records of entries that are gone (newest record first). */
export function deletedEntries(kept) {
  const gone = kept.filter((record) => record.isDeleted);
  return gone.filter((record, index) => gone.findIndex((other) => other.entryId === record.entryId) === index);
}

/** Runs a vault request again, with the person's agreement, when the oldest kept files must leave to make room. */
export async function withKeptRoom(send, path) {
  try { return await send(path); }
  catch (failure) {
    if (failure.status !== 409 || failure.body?.code !== "keptfull") throw failure;
    const names = failure.body.files.map((file) => `${file.name} (${file.service})`).join(", ");
    const isAgreed = await noyauConfirm(tr("vault.keptFullAsk", names), { title: tr("vault.keptFullTitle"), confirmLabel: tr("common.continue"), tone: "danger" });
    if (!isAgreed) throw Object.assign(new Error(tr("vault.keptFullCancelled")), { status: 409 });
    return send(`${path}${path.includes("?") ? "&" : "?"}dropOldestFiles=1`);
  }
}

/** Both ways to delete, side by side, each saying what it does. */
export function DeleteEntryDialog({ entry, onDelete, onClose }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const run = async (kind) => {
    setBusy(kind);
    setError("");
    try { await onDelete({ permanent: kind === "permanent" }); }
    catch (failure) { setError(failure.message); setBusy(""); }
  };
  return <Modal role="alertdialog" title={tr("vault.deleteTitle", entry.service)} onClose={onClose} dismissible={!busy} bodyClassName="nykp-body" actions={[{ label: tr("common.cancel"), onClick: onClose, disabled: Boolean(busy) }]}>
    <div className="nykp-choices">
      <section className="nykp-choice">
        <h3>{tr("vault.deleteForNow")}</h3>
        <p>{tr("vault.deleteForNowHelp")}</p>
        <Button variant="primary" block busy={busy === "kept"} disabled={Boolean(busy)} onClick={() => run("kept")}>{tr("common.delete")}</Button>
      </section>
      <section className="nykp-choice">
        <h3>{tr("vault.deleteForGood")}</h3>
        <p>{tr("vault.deleteForGoodHelp")}</p>
        <Button variant="danger" block busy={busy === "permanent"} disabled={Boolean(busy)} onClick={() => run("permanent")}>{tr("vault.deletePermanently")}</Button>
      </section>
    </div>
    <Banner tone="warning">{tr("vault.revokeLeakedKey")}</Banner>
    {error && <Banner tone="error">{error}</Banner>}
  </Modal>;
}

/** An entry repaired at unlock: its secrets are to be changed, and only the person knows when that is done. */
export function ExposedNotice({ onDone }) {
  const [busy, setBusy] = useState(false);
  const done = async () => { setBusy(true); try { await onDone(); } finally { setBusy(false); } };
  return <Banner tone="warning" className="nykp-exposed" action={<Button size="sm" busy={busy} onClick={done}>{tr("vault.exposedDone")}</Button>}>{tr("vault.exposedEntry")}</Banner>;
}

function KeptSecret({ record, name, call, action, onError }) {
  const [value, setValue] = useState(null);
  useEffect(() => { if (value === null) return undefined; const timer = setTimeout(() => setValue(null), REVEAL_MS); return () => clearTimeout(timer); }, [value]);
  const toggle = async () => {
    if (value !== null) return setValue(null);
    try { setValue((await call(`/kept/${record.id}/reveal`, { method: "POST", body: JSON.stringify({ name }) })).value); }
    catch (failure) { onError(failure.message); }
  };
  return <div className="nykp-row">
    <span title={name}>{name}</span>
    <code className={value === null ? "is-hidden" : ""}>{value ?? "••••••••••••"}</code>
    <div className="nykp-actions"><Button size="sm" onClick={toggle}>{value === null ? tr("common.show") : tr("common.hide")}</Button>{action}</div>
  </div>;
}

function KeptRecord({ record, call, busy, onRestore, onError }) {
  const restore = (pick, label) => <Button size="sm" disabled={busy} aria-label={tr("vault.restoreItem", label)} onClick={() => onRestore(record, pick)}>{tr("common.restore")}</Button>;
  const fields = Object.entries(record.fields);
  const canRestoreAll = record.isReadable && fields.length + record.secrets.length + record.files.filter((file) => file.isKept).length > 1;
  return <section className="nykp-record">
    <header>
      <div><h3>{moment(record.at)}</h3><small>{tr(CHANGES[record.action] || CHANGES.update)} · {tr("vault.erasedOn", day(record.expiresAt))}</small></div>
      {canRestoreAll && <Button size="sm" disabled={busy} onClick={() => onRestore(record, {})}>{tr("vault.restoreAll")}</Button>}
    </header>
    {!record.isReadable && <small>{tr("vault.keptUnreadable")}</small>}
    {record.isReadable && <>
      {fields.map(([name, value]) => <div className="nykp-row" key={name}><span>{tr(FIELD_LABELS[name])}</span><code>{value}</code><div className="nykp-actions">{restore({ field: name }, tr(FIELD_LABELS[name]))}</div></div>)}
      {record.secrets.map((name) => <KeptSecret key={name} record={record} name={name} call={call} onError={onError} action={restore({ secret: name }, name)} />)}
      {record.files.map((file) => <div className="nykp-row" key={file.name}><span title={file.name}>{file.name}</span><code className="is-hidden">{file.isKept ? tr("common.file") : tr("vault.fileNoLongerKept")}</code>{file.isKept && <div className="nykp-actions">{restore({ file: file.name }, file.name)}</div>}</div>)}
    </>}
  </section>;
}

/** What an entry's edits replaced in the last 30 days. */
export function PreviousValuesDialog({ entry, records, call, onRestore, onForget, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const run = async (work, done) => {
    setBusy(true);
    setError("");
    setNote("");
    try { await work(); setNote(done); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  const forget = async () => {
    if (await noyauConfirm(tr("vault.forgetAsk", entry.service), { title: tr("vault.forgetTitle"), confirmLabel: tr("vault.forget"), tone: "danger" })) await run(onForget, tr("vault.forgotten"));
  };
  return <Modal title={tr("vault.previousValuesOf", entry.service)} description={tr("vault.previousValuesHelp")} onClose={onClose} bodyClassName="nykp-body" footStart={records.length > 0 && <Button variant="danger" disabled={busy} onClick={forget}>{tr("vault.forget")}</Button>} actions={[{ label: tr("common.close"), onClick: onClose }]}>
    {error && <Banner tone="error">{error}</Banner>}
    {note && <Banner tone="success">{note}</Banner>}
    {!records.length && !note && <p>{tr("vault.noPreviousValues")}</p>}
    {records.map((record) => <KeptRecord key={record.id} record={record} call={call} busy={busy} onError={setError} onRestore={(item, pick) => run(() => onRestore(item, pick), tr("vault.restored"))} />)}
  </Modal>;
}

/** The "Recently deleted" tab, in the look of the entries it sits next to. */
export function DeletedList({ records, onRestore, onForget }) {
  const [busy, setBusy] = useState("");
  const run = async (record, work) => { setBusy(record.id); try { await work(record); } finally { setBusy(""); } };
  const forget = async (record) => {
    if (await noyauConfirm(tr("vault.deleteForGoodAsk", record.service), { title: tr("vault.deletePermanently"), confirmLabel: tr("vault.deletePermanently"), tone: "danger" })) await run(record, onForget);
  };
  if (!records.length) return <div className="vault-empty">{tr("vault.nothingDeleted")}</div>;
  return <div className="vault-list nykp-deleted">
    {records.map((record) => <article key={record.id} className="vault-card">
      <header>
        <div><h3>{record.service}</h3></div>
        <div className="vault-card-actions">
          <button type="button" disabled={Boolean(busy) || !record.isReadable} onClick={() => run(record, onRestore)}>{tr("common.restore")}</button>
          <button type="button" className="danger" disabled={Boolean(busy)} onClick={() => forget(record)}>{tr("vault.deletePermanently")}</button>
        </div>
      </header>
      <p className="vault-notes">{record.isReadable ? tr("vault.deletedOn", day(record.at), day(record.expiresAt)) : tr("vault.keptUnreadable")}</p>
    </article>)}
  </div>;
}
