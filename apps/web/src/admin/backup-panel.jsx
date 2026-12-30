// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { LOCALE, tr, trCount, trKey } from "../i18n.js";
import { AppIcon } from "../app-icon.jsx";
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
import { AdminSkeleton } from "./admin-skeleton.jsx";
import "./backup-panel.css";

const CATEGORY_LABELS = {
  core: trKey("backup.category.core"), conversations: trKey("backup.category.conversations"), attachments: trKey("backup.category.attachments"),
  projectFiles: trKey("backup.category.projectFiles"), code: trKey("backup.category.code"), secrets: trKey("backup.category.secrets"),
};
const NOT_COVERED = {
  ssh: trKey("backup.notCovered.ssh"), gitCredentials: trKey("backup.notCovered.gitCredentials"), lfs: trKey("backup.notCovered.lfs"), keychain: trKey("backup.notCovered.keychain"),
  submodules: trKey("backup.notCovered.submodules"), ignoredFiles: trKey("backup.notCovered.ignoredFiles"), caches: trKey("backup.notCovered.caches"),
};
const REASONS = {
  secretName: trKey("backup.reason.secretName"), needsEncryption: trKey("backup.reason.needsEncryption"), envLink: trKey("backup.reason.envLink"), tooLarge: trKey("backup.reason.tooLarge"),
  EACCES: trKey("backup.reason.unreadable"), EPERM: trKey("backup.reason.unreadable"), changing: trKey("backup.reason.changing"), projectFolderTooWide: trKey("backup.reason.tooWide"), folderNotAllowed: trKey("backup.reason.notAllowed"),
};
const INTERVALS = [[1, trKey("backup.every.hour")], [6, trKey("backup.every.sixHours")], [12, trKey("backup.every.twelveHours")], [24, trKey("backup.every.day")], [168, trKey("backup.every.week")]];
const RETENTIONS = {
  short: { allDays: 1, daily: 7, weekly: 4, monthly: 0 },
  standard: { allDays: 2, daily: 14, weekly: 8, monthly: 6 },
  long: { allDays: 7, daily: 30, weekly: 26, monthly: 24 },
};
const KEEP_LABELS = { short: [trKey("backup.keep.short"), trKey("backup.keep.short.hint")], standard: [trKey("backup.keep.standard"), trKey("backup.keep.standard.hint")], long: [trKey("backup.keep.long"), trKey("backup.keep.long.hint")] };
const CONTENT_LABELS = { everything: [trKey("backup.content.everything"), trKey("backup.content.everything.hint")], light: [trKey("backup.content.light"), trKey("backup.content.light.hint")], custom: [trKey("backup.content.custom"), trKey("backup.content.custom.hint")] };
const LIMIT = 100 * 1024 * 1024;
// Small files would read "0 MB", as if nothing of them were kept.
const size = (bytes) => (bytes > 0 && bytes < 1024 * 1024
  ? new Intl.NumberFormat(LOCALE, { style: "unit", unit: "kilobyte", maximumFractionDigits: 0 }).format(Math.max(1, bytes / 1024))
  : formatKb(Math.ceil(Number(bytes || 0) / 1024)));
// A long path keeps its start and its end: both say which folder it is.
const shortPath = (value, max = 38) => (value && value.length > max ? `${value.slice(0, Math.floor(max * 0.4))}…${value.slice(-Math.ceil(max * 0.6))}` : value);
const Path = ({ value }) => <code title={value}>{shortPath(value)}</code>;
const date = (value) => (value ? new Date(value).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" }) : tr("backup.never"));
const post = (api, path, body = {}) => api(`/api/backups${path}`, { method: "POST", body: JSON.stringify(body) });

/** Runs one action at a time and keeps its error next to the card that asked. */
function useAction() {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const run = useCallback(async (name, work) => {
    setBusy(name);
    setError("");
    try { return await work(); }
    catch (failure) { setError(failure.message); return null; }
    finally { setBusy(""); }
  }, []);
  return { busy, error, run };
}

function Twice({ label, confirm, busy, onConfirm }) {
  const [asked, setAsked] = useState(false);
  return <Button size="sm" variant={asked ? "danger" : "ghost"} busy={busy} onClick={() => { if (asked) onConfirm(); setAsked(!asked); }} onBlur={() => setAsked(false)}>{asked ? confirm : label}</Button>;
}

function Problem({ text }) {
  return text ? <p className="ny-backup-error" role="alert">{text}</p> : null;
}

// First the folder, then the recovery key: automatic backup only starts once a group of it is typed back.
function Setup({ api, onDone, onCancel }) {
  const [destination, setDestination] = useState("");
  const [encrypted, setEncrypted] = useState(true);
  const [prepared, setPrepared] = useState(null);
  const [typed, setTyped] = useState("");
  const { busy, error, run } = useAction();
  const prepare = (event) => { event.preventDefault(); void run("prepare", async () => setPrepared(await post(api, "/prepare", { destination, encrypted }))); };
  const activate = (event) => {
    event.preventDefault();
    void run("activate", async () => { const status = await post(api, "/activate", { confirmation: typed }); onDone(status); void post(api, "/run").then(onDone, () => {}); });
  };
  return <Card className="ny-backup-card" title={tr("backup.setup.title")} description={tr("backup.setup.description")}
    actions={onCancel && <Button variant="ghost" size="sm" onClick={onCancel}>{tr("common.cancel")}</Button>}>
    {!prepared && <form className="ny-backup-body" onSubmit={prepare}>
      <Field label={tr("backup.destination")} hint={tr("backup.destination.hint")}>
        <TextInput value={destination} onChange={(event) => setDestination(event.target.value)} required spellCheck={false} autoCapitalize="off" />
      </Field>
      <SettingsRow className="ny-backup-row" label={tr("backup.encrypt")} hint={encrypted ? tr("backup.encrypt.on") : tr("backup.encrypt.off")}>
        <Switch label={tr("backup.encrypt")} checked={encrypted} onChange={setEncrypted} />
      </SettingsRow>
      <Problem text={error} />
      <div className="ny-backup-actions"><Button variant="primary" type="submit" busy={busy === "prepare"}>{tr("backup.continue")}</Button></div>
    </form>}
    {prepared && <form className="ny-backup-body" onSubmit={activate}>
      {prepared.sameDisk && <Banner tone="warning" title={tr("backup.sameDisk.title")}>{tr("backup.sameDisk.body")}</Banner>}
      {prepared.recoveryKey && <>
        <p>{tr("backup.key.keep")}</p>
        <Copy block>{prepared.recoveryKey}</Copy>
        <Field label={tr("backup.key.typeGroup", prepared.askGroup)}>
          <TextInput value={typed} onChange={(event) => setTyped(event.target.value)} maxLength={4} required spellCheck={false} autoCapitalize="characters" autoComplete="off" />
        </Field>
      </>}
      {prepared.existing && prepared.encrypted && <Field label={tr("backup.key.existing")}>
        <TextInput value={typed} onChange={(event) => setTyped(event.target.value)} required spellCheck={false} autoComplete="off" />
      </Field>}
      {!prepared.encrypted && <Banner tone="warning" title={tr("backup.plain.title")}>{tr("backup.plain.body")}</Banner>}
      <Problem text={error} />
      <div className="ny-backup-actions">
        <Button variant="ghost" onClick={() => { setPrepared(null); setTyped(""); }}>{tr("common.back")}</Button>
        <Button variant="primary" type="submit" busy={busy === "activate"}>{tr("backup.turnOn")}</Button>
      </div>
    </form>}
  </Card>;
}

function badge(status) {
  if (status.progress) return [tr("backup.state.running"), ""];
  if (status.lastError) return [tr("backup.state.failed"), "danger"];
  if (!status.last) return [tr("backup.state.none"), ""];
  return status.last.status === "complete" ? [tr("backup.state.complete"), "ok"] : [tr("backup.state.incomplete"), "danger"];
}

function ItemList({ summary, items }) {
  if (!items?.length) return null;
  return <details className="ny-backup-list">
    <summary>{summary}</summary>
    <ul>{items.map((item, index) => <li key={index}><span>{item.name || item.p || item.path}</span><small>{REASONS[item.reason] ? tr(REASONS[item.reason]) : item.reason}</small></li>)}</ul>
  </details>;
}

function Overview({ api, status, onStatus, onChangeDestination }) {
  const { busy, error, run } = useAction();
  const [newKey, setNewKey] = useState("");
  const act = (name, work) => () => void run(name, async () => { const next = await work(); if (next?.settings) onStatus(next); });
  const [label, level] = badge(status);
  const last = status.last;
  return <Card className="ny-backup-card" title={tr("backup.title")} actions={<span className={`nyadm-badge ${level}`}>{label}</span>}>
    <div className="ny-backup-body">
      {status.available === false && !status.progress && <Banner tone="error" title={tr("backup.unreachable.title")}>{tr("backup.unreachable.body")}</Banner>}
      {status.stale && <Banner tone="error" title={tr("backup.stale.title")}>{tr("backup.stale.body", date(status.lastGoodAt))}</Banner>}
      {status.lastError && <Banner tone="error" title={tr("backup.failed.title")}>{status.lastError.message}</Banner>}
      {status.pruneSuspended && <Banner tone="warning" title={tr("backup.drops.title")} action={<Button size="sm" busy={busy === "drops"} onClick={act("drops", () => post(api, "/confirm-drops"))}>{tr("backup.drops.confirm")}</Button>}>
        {status.drops.map((drop) => tr("backup.drops.line", tr(CATEGORY_LABELS[drop.category]), drop.before, drop.after)).join(" ")}
      </Banner>}
      {status.sameDisk && <Banner tone="warning" title={tr("backup.sameDisk.title")}>{tr("backup.sameDisk.body")}</Banner>}
      <dl className="ny-backup-facts">
        <div><dt>{tr("backup.destination")}</dt><dd><Path value={status.settings.destination} /></dd></div>
        <div><dt>{tr("backup.lastComplete")}</dt><dd>{date(status.lastGoodAt)}{last ? ` · ${size(last.bytes)}` : ""}</dd></div>
        <div><dt>{tr("backup.encryption")}</dt><dd>{status.settings.encrypted ? tr("backup.encryption.on") : tr("backup.encryption.off")}</dd></div>
      </dl>
      {status.progress && <p className="ny-backup-progress" role="status">{tr("backup.progress", status.progress.done, status.progress.total)}</p>}
      {last && <ItemList summary={tr("backup.failedItems", last.failedItems.length)} items={last.failedItems} />}
      {last && <ItemList summary={tr("backup.excludedItems", last.excludedItems.length)} items={last.excludedItems} />}
      {newKey && <><p>{tr("backup.key.replaced")}</p><Copy block>{newKey}</Copy></>}
      <Problem text={error} />
      <div className="ny-backup-actions ny-backup-main">
        <MenuSelect className="ny-backup-more" label={tr("backup.more")} value="" trigger={<AppIcon name="more" size={18} />}
          options={[...(status.settings.encrypted ? [{ value: "key", label: tr("backup.key.new") }] : []), { value: "folder", label: tr("backup.destination.change") }]}
          onChange={(value) => (value === "folder" ? onChangeDestination() : act("key", async () => setNewKey((await post(api, "/recovery-key")).recoveryKey))())} />
        <Button variant="primary" busy={Boolean(status.progress) || busy === "run"} onClick={act("run", () => post(api, "/run"))}>{tr("backup.runNow")}</Button>
      </div>
    </div>
  </Card>;
}

function Choices({ api, status, onStatus }) {
  const { settings } = status;
  const { busy, error, run } = useAction();
  const [sizes, setSizes] = useState(null);
  const asked = useRef(0);
  const choice = JSON.stringify([settings.option, settings.custom, settings.limitBytes]);
  useEffect(() => {
    const turn = ++asked.current;
    setSizes(null);
    post(api, "/estimate").then((value) => { if (turn === asked.current) setSizes(value); }, () => { if (turn === asked.current) setSizes({ failed: true }); });
  }, [api, choice]);
  const save = (patch) => void run("save", async () => onStatus(await api("/api/backups", { method: "PUT", body: JSON.stringify(patch) })));
  const retention = Object.keys(RETENTIONS).find((name) => JSON.stringify(RETENTIONS[name]) === JSON.stringify(settings.retention)) || "standard";
  const custom = settings.option === "custom";
  return <Card className="ny-backup-card" title={tr("backup.choices.title")}
    description={sizes === null ? tr("backup.estimating") : sizes.failed ? tr("backup.estimate.failed")
      : [tr("backup.estimate", size(sizes.bytes), sizes.files), sizes.repositories ? trCount(sizes.repositories, "backup.estimate.repository", "backup.estimate.repositories") : ""].filter(Boolean).join(" · ")}>
    <SettingsRow label={tr("backup.automatic")}>
      <Switch label={tr("backup.automatic")} checked={settings.enabled} disabled={busy === "save"} onChange={(enabled) => save({ enabled })} />
    </SettingsRow>
    <SettingsRow label={tr("backup.frequency")}>
      <MenuSelect className="ny-backup-select" label={tr("backup.frequency")} value={String(settings.intervalHours)} options={INTERVALS.map(([value, label]) => ({ value: String(value), label: tr(label) }))} onChange={(value) => save({ intervalHours: Number(value) })} />
    </SettingsRow>
    <SettingsRow label={tr("backup.keep")} hint={tr(KEEP_LABELS[retention][1])}>
      <MenuSelect className="ny-backup-select" label={tr("backup.keep")} value={retention} options={Object.keys(RETENTIONS).map((value) => ({ value, label: tr(KEEP_LABELS[value][0]) }))} onChange={(value) => save({ retention: RETENTIONS[value] })} />
    </SettingsRow>
    <SettingsRow label={tr("backup.content")} hint={tr(CONTENT_LABELS[settings.option][1], size(LIMIT))}>
      <Segmented label={tr("backup.content")} value={settings.option} onChange={(option) => save({ option })}
        options={Object.keys(CONTENT_LABELS).map((value) => ({ value, label: tr(CONTENT_LABELS[value][0]) }))} />
    </SettingsRow>
    {custom && Object.keys(CATEGORY_LABELS).map((name) => {
      const locked = name === "core" || (name === "secrets" && !settings.encrypted);
      const on = name === "core" || (name === "secrets" ? settings.encrypted && settings.custom.secrets !== false : settings.custom[name] !== false);
      const total = sizes?.totals?.[name];
      return <SettingsRow key={name} className="ny-backup-sub" label={tr(CATEGORY_LABELS[name])} hint={total?.bytes && on ? size(total.bytes) : name === "secrets" && !settings.encrypted ? tr("backup.reason.needsEncryption") : ""}>
        <Switch label={tr(CATEGORY_LABELS[name])} checked={on} disabled={locked || busy === "save"} onChange={(value) => save({ custom: { ...settings.custom, [name]: value } })} />
      </SettingsRow>;
    })}
    {custom && <SettingsRow className="ny-backup-sub" label={tr("backup.largeFiles", size(LIMIT))}>
      <Switch label={tr("backup.largeFiles", size(LIMIT))} checked={settings.custom.largeFiles !== false} disabled={busy === "save"} onChange={(value) => save({ custom: { ...settings.custom, largeFiles: value } })} />
    </SettingsRow>}
    <Problem text={error} />
  </Card>;
}

const SCOPES = [["all", trKey("backup.scope.all")], ["project", trKey("backup.scope.project")], ["conversation", trKey("backup.scope.conversation")], ["file", trKey("backup.scope.file")]];

const when = (item) => [date(item.createdAt), size(item.bytes), item.status === "complete" ? "" : tr("backup.state.incomplete")].filter(Boolean).join(" · ");

function Versions({ items, chosen, onChoose }) {
  return <ul className="ny-backup-versions" aria-label={tr("backup.restore.version")}>
    {items.map((item) => <li key={item.name}><button type="button" aria-pressed={item.name === chosen} onClick={() => onChoose(item.name)}>{when(item)}</button></li>)}
  </ul>;
}

// What a restore left behind: its outcome, and the folders holding what it replaced.
function Aftermath({ api, status, onStatus }) {
  const { busy, error, run } = useAction();
  const report = status.restoreReport;
  const failed = report && (report.status === "unchanged" || report.failed.length > 0);
  return <>
    {!status.pendingRestore && report && <Banner tone={failed ? "error" : "success"}
      title={report.status === "unchanged" ? tr("backup.report.unchanged") : tr("backup.report.title", date(report.appliedAt))}>
      {report.status === "unchanged" ? report.reason : report.failed.length ? tr("backup.report.failed", report.failed.length) : trCount(report.files, "backup.report.file", "backup.report.files")}
    </Banner>}
    {status.setAside.map((folder) => <SettingsRow key={folder.name} className="ny-backup-row" label={tr("backup.aside", size(folder.bytes))} hint={<Path value={folder.path} />}>
      <Twice label={tr("common.delete")} confirm={tr("backup.aside.confirm")} busy={busy === folder.name}
        onConfirm={() => void run(folder.name, async () => onStatus(await post(api, "/delete-set-aside", { name: folder.name })))} />
    </SettingsRow>)}
    <Problem text={error} />
  </>;
}

function Restore({ api, status, onStatus }) {
  const configured = Boolean(status.settings.destination);
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(configured ? "here" : "folder");
  const [folder, setFolder] = useState("");
  const [recoveryKey, setRecoveryKey] = useState("");
  const [found, setFound] = useState(null);
  const [repository, setRepository] = useState("");
  const [snapshots, setSnapshots] = useState(null);
  const [snapshot, setSnapshot] = useState("");
  const [contents, setContents] = useState(null);
  const [scope, setScope] = useState("all");
  const [target, setTarget] = useState("");
  const [filter, setFilter] = useState("");
  const [signIns, setSignIns] = useState(false);
  const [seen, setSeen] = useState(null);
  const [forgotten, setForgotten] = useState("");
  const [manual, setManual] = useState(false);
  const { busy, error, run } = useAction();
  const source = from === "folder" ? { destination: folder, repository, recoveryKey } : null;

  const clear = () => { setSnapshots(null); setSnapshot(""); setContents(null); setSeen(null); };
  const openSnapshot = async (name, using = source) => {
    setSnapshot(name);
    setSeen(null);
    setTarget("");
    setContents(await post(api, "/contents", { source: using, snapshot: name }));
  };
  // This machine's own backups are listed as they are, and again after each run.
  useEffect(() => {
    if (!configured || from !== "here") return;
    post(api, "/snapshots", { source: null }).then(setSnapshots, () => setSnapshots(null));
  }, [api, configured, from, status.lastRunAt]);

  const choose = (name) => { setOpen(true); void run("list", () => openSnapshot(name)); };
  const start = () => {
    setOpen(true);
    const first = snapshots?.find((item) => item.status === "complete") || snapshots?.[0];
    if (first && from === "here") choose(first.name);
  };
  const close = () => { setOpen(false); setSeen(null); setContents(null); setSnapshot(""); if (from === "folder") { setSnapshots(null); setFound(null); } };
  const openFolder = (event) => {
    event.preventDefault();
    void run("folder", async () => {
      clear();
      const inspected = await post(api, "/inspect", { destination: folder });
      setFound(inspected.backups);
      if (!inspected.backups.length) throw new Error(tr("backup.restore.none"));
      const chosen = repository || inspected.backups[0].repository;
      setRepository(chosen);
      const using = { ...source, repository: chosen };
      const items = await post(api, "/snapshots", { source: using });
      setSnapshots(items);
      if (items[0]) await openSnapshot((items.find((item) => item.status === "complete") || items[0]).name, using);
    });
  };

  const fileKey = (file) => `${file.r}\n${file.p}`;
  const files = contents?.files || [];
  const targets = scope === "project" ? (contents?.projects || []).map((item) => ({ value: item.id, label: item.name }))
    : scope === "conversation" ? (contents?.conversations || []).map((item) => ({ value: item.id, label: item.name }))
      : scope === "file" ? files.filter((file) => !filter || file.p.toLowerCase().includes(filter.toLowerCase())).slice(0, 100).map((file) => ({ value: fileKey(file), label: shortPath(file.p, 48) })) : [];
  const chosen = targets.some((item) => item.value === target) ? target : targets[0]?.value || "";
  const attachment = scope === "file" && from === "here" ? files.find((file) => fileKey(file) === chosen && file.k === "attachments") : null;
  const request = () => ({
    source, snapshot, options: { signIns },
    scope: scope === "all" ? { type: "all" } : scope === "file" ? { type: "file", r: chosen.split("\n")[0], p: chosen.split("\n")[1] } : { type: scope, id: chosen },
  });

  const restart = () => void run("restart", async () => {
    const { restarting } = await post(api, "/restart");
    if (!restarting) setManual(true);
    else setTimeout(() => window.location.reload(), 8000);
  });

  const pending = status.pendingRestore;
  const listed = snapshots?.length > 0;
  return <Card className="ny-backup-card" title={tr("backup.restore.title")}>
    <div className="ny-backup-body">
      {pending && <Banner tone="warning" title={tr("backup.pending.title")} action={<>
        <Button size="sm" variant="ghost" busy={busy === "cancel"} onClick={() => void run("cancel", async () => onStatus(await api("/api/backups/restore", { method: "DELETE" })))}>{tr("common.cancel")}</Button>
        <Button size="sm" variant="primary" busy={busy === "restart"} onClick={restart}>{tr("backup.pending.restart")}</Button>
      </>}>{manual ? tr("backup.pending.manual") : trCount(pending.files, "backup.pending.file", "backup.pending.files")}</Banner>}
      <Aftermath api={api} status={status} onStatus={onStatus} />
      {open && configured && <Segmented label={tr("backup.restore.from")} value={from} onChange={(value) => { setFrom(value); clear(); setFound(null); setRepository(""); }}
        options={[{ value: "here", label: tr("backup.restore.here") }, { value: "folder", label: tr("backup.restore.folder") }]} />}
      {open && from === "folder" && <form className="ny-backup-source" onSubmit={openFolder}>
        <Field label={tr("backup.destination")}><TextInput value={folder} onChange={(event) => { setFolder(event.target.value); setRepository(""); clear(); }} required spellCheck={false} autoCapitalize="off" /></Field>
        <Field label={tr("backup.key.label")} hint={tr("backup.key.ifEncrypted")}><TextInput value={recoveryKey} onChange={(event) => setRecoveryKey(event.target.value)} spellCheck={false} autoComplete="off" /></Field>
        {found?.length > 1 && <Field label={tr("backup.restore.machine")}><MenuSelect label={tr("backup.restore.machine")} value={repository} options={found.map((item) => ({ value: item.repository, label: item.repository }))} onChange={(value) => { setRepository(value); clear(); }} /></Field>}
        <div className="ny-backup-actions"><Button type="submit" busy={busy === "folder"}>{tr("backup.restore.openFolder")}</Button></div>
      </form>}
      {listed && (from === "here" || open) && <Versions items={snapshots} chosen={open ? snapshot : ""} onChoose={choose} />}
      {snapshots && !snapshots.length && <p>{tr("backup.restore.none")}</p>}
      {open && listed && contents && <>
        <Segmented label={tr("backup.restore.what")} value={scope} onChange={(value) => { setScope(value); setSeen(null); }} options={SCOPES.map(([value, label]) => ({ value, label: tr(label) }))} />
        {scope === "file" && <Field label={tr("backup.restore.search")}><TextInput value={filter} onChange={(event) => { setFilter(event.target.value); setSeen(null); }} spellCheck={false} /></Field>}
        {scope !== "all" && (targets.length ? <MenuSelect className="ny-backup-target" label={tr("backup.restore.what")} value={chosen} options={targets} onChange={(value) => { setTarget(value); setSeen(null); }} /> : <p>{tr("backup.restore.nothing")}</p>)}
        {attachment && (forgotten === chosen ? <p role="status">{tr("backup.forget.done")}</p>
          : <div className="ny-backup-actions"><Twice label={tr("backup.forget")} confirm={tr("backup.forget.confirm")} busy={busy === "forget"}
            onConfirm={() => void run("forget", async () => { await post(api, "/forget", { path: attachment.p }); setForgotten(chosen); })} /></div>)}
        <SettingsRow className="ny-backup-row" label={tr("backup.restore.signIns")} hint={tr("backup.restore.signIns.hint")}>
          <Switch label={tr("backup.restore.signIns")} checked={signIns} onChange={(value) => { setSignIns(value); setSeen(null); }} />
        </SettingsRow>
        {seen && <div className="ny-backup-preview" role="status">
          <strong>{tr("backup.preview", seen.added, seen.replaced, seen.unchanged)}</strong>
          <small>{tr("backup.preview.aside")}</small>
          {seen.repositories.map((item) => <small key={item.root}>{tr(item.exists ? "backup.preview.repoKept" : "backup.preview.repoNew", shortPath(item.root))}</small>)}
          {seen.passwordsRemoved && <small>{tr("backup.preview.passwords")}</small>}
          {seen.unavailable.length > 0 && <small>{trCount(seen.unavailable.length, "backup.preview.leftOut", "backup.preview.leftOutPlural")}</small>}
        </div>}
      </>}
      <Problem text={error} />
      <div className="ny-backup-actions ny-backup-main">
        {!open && <Button disabled={configured && !listed} onClick={start}>{tr(configured ? "backup.restore.open" : "backup.restore.openBackup")}</Button>}
        {open && <Button variant="ghost" onClick={close}>{tr("common.cancel")}</Button>}
        {open && contents && <Button variant={seen ? "secondary" : "primary"} busy={busy === "preview"} disabled={scope !== "all" && !chosen} onClick={() => void run("preview", async () => setSeen(await post(api, "/preview", request())))}>{tr("backup.restore.preview")}</Button>}
        {open && seen && <Button variant="primary" busy={busy === "restore"} onClick={() => void run("restore", async () => { await post(api, "/restore", request()); close(); onStatus(await api("/api/backups")); })}>{tr("backup.restore.apply")}</Button>}
      </div>
    </div>
  </Card>;
}

export default function BackupPanel({ api }) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [changing, setChanging] = useState(false);
  const load = useCallback(() => api("/api/backups").then((value) => { if (value?.settings) { setStatus(value); setError(""); } }, (failure) => setError(failure.message)), [api]);
  const running = Boolean(status?.progress);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(load, 1500);
    return () => clearInterval(timer);
  }, [running, load]);
  const { busy, error: resumeError, run } = useAction();
  if (!status) return <Card className="ny-backup-card" title={tr("common.backups")} aria-busy={!error}>{error ? <Problem text={error} /> : <AdminSkeleton kind="rows" count={3} />}</Card>;
  const configured = Boolean(status.settings.destination);
  return <>
    {status.outgoingPaused && <Card className="ny-backup-card"><div className="ny-backup-body">
      <Banner tone="warning" title={tr("backup.paused.title")} action={<Button size="sm" variant="primary" busy={busy === "resume"} onClick={() => void run("resume", async () => setStatus(await post(api, "/resume-outgoing")))}>{tr("backup.paused.resume")}</Button>}>{tr("backup.paused.body")}</Banner>
      <Problem text={resumeError} />
    </div></Card>}
    {!configured || changing
      ? <Setup api={api} onDone={(value) => { setStatus(value); setChanging(false); }} onCancel={changing ? () => setChanging(false) : null} />
      : <>
        <Overview api={api} status={status} onStatus={setStatus} onChangeDestination={() => setChanging(true)} />
        <Choices api={api} status={status} onStatus={setStatus} />
      </>}
    <Restore key={status.settings.destination} api={api} status={status} onStatus={setStatus} />
    <Card className="ny-backup-card">
      <details className="ny-backup-fold">
        <summary>{tr("backup.notCovered.title")}</summary>
        <ul className="ny-backup-not">{status.notCovered.map((name) => <li key={name}>{tr(NOT_COVERED[name])}</li>)}</ul>
      </details>
    </Card>
  </>;
}
