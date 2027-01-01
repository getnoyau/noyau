// SPDX-License-Identifier: AGPL-3.0-only
// Memory tab of a project: the short facts every agent of the project receives, those to check, and the ones proposed from old notes.
import React, { useCallback, useEffect, useState } from "react";
import "./project-memory.css";
import { tr, trPlural } from "../../i18n.js";
import { AppIcon } from "../../app-icon.jsx";
import { relativeDate } from "../../relative-date.js";
import { useCachedView } from "../../app/view-cache.js";
import { Banner } from "../../ui/banner.jsx";
import { Button } from "../../ui/button.jsx";
import { Chip } from "../../ui/chip.jsx";
import { EmptyState } from "../../ui/empty-state.jsx";
import { Field, TextArea, TextInput } from "../../ui/field.jsx";
import { Segmented } from "../../ui/segmented.jsx";
import { Skeleton } from "../../ui/skeleton.jsx";
import { KIND_LABELS, factDay as day } from "./fact-labels.js";
import { KINDS, proposalsToShow, replacedBy, subjectKey } from "./project-memory-model.js";

const MAX_CHARS = 400;
const GROUP_LABELS = { constraint: () => tr("projectMemory.constraints"), state: () => tr("projectMemory.states"), decision: () => tr("projectMemory.decisions"), howto: () => tr("projectMemory.howtos") };

// What disappears from the active facts, shown before the click that replaces it.
function Replaces({ fact }) {
  return fact && <p className="nypm-replaces"><strong>{tr("projectMemory.replaces", KIND_LABELS[fact.kind]())}</strong> {fact.text}</p>;
}

function FactForm({ start, facts = [], isNew = false, isBusy, submitLabel, onSubmit, onCancel }) {
  const [subject, setSubject] = useState(start.key || "");
  const [text, setText] = useState(start.text || "");
  const [kind, setKind] = useState(start.kind || "decision");
  const [errors, setErrors] = useState({});
  const replaced = isNew ? replacedBy(facts, subjectKey(subject)) : null;
  const submit = (event) => {
    event.preventDefault();
    const key = isNew ? subjectKey(subject) : start.key;
    const found = { subject: key.length < 2 ? tr("projectMemory.subjectMissing") : "", text: text.trim() ? "" : tr("projectMemory.textMissing") };
    setErrors(found);
    if (!found.subject && !found.text) onSubmit({ key, kind, text: text.trim(), ...(isNew ? { replaces: replaced?.id } : {}) });
  };
  return (
    <form className="nypm-form" onSubmit={submit}>
      {isNew && <Field label={tr("projectMemory.subject")} hint={tr("projectMemory.subjectHint")} error={errors.subject}><TextInput value={subject} maxLength={60} autoFocus onChange={(event) => setSubject(event.target.value)} /></Field>}
      <Replaces fact={replaced} />
      <Field label={tr("projectMemory.fact")} hint={tr("projectMemory.factHint", text.length, MAX_CHARS)} error={errors.text}><TextArea value={text} rows={4} maxLength={MAX_CHARS} autoFocus={!isNew} onChange={(event) => setText(event.target.value)} /></Field>
      <Segmented label={tr("projectMemory.kind")} value={kind} onChange={setKind} options={KINDS.map((value) => ({ value, label: KIND_LABELS[value]() }))} />
      <div className="nypm-actions">
        <Button type="submit" variant="primary" busy={isBusy}>{replaced ? tr("projectMemory.replace") : submitLabel}</Button>
        <Button variant="ghost" disabled={isBusy} onClick={onCancel}>{tr("common.cancel")}</Button>
      </div>
    </form>
  );
}

function Meta({ fact }) {
  const { source } = fact;
  const parts = [
    source.agent, relativeDate(Date.parse(fact.verifiedAt)),
    source.commit && tr("projectMemory.commit", source.commit.slice(0, 8)), ...(source.files || []),
    fact.expiresAt && fact.status === "current" && tr("projectMemory.until", day(fact.expiresAt)),
    fact.visibility === "private" && tr("projectMemory.private"),
  ].filter(Boolean);
  return <small className="nypm-meta">{parts.join(" · ")}</small>;
}

const doubtLabel = ({ kind, name }) => (kind === "file" ? tr("projectMemory.fileGone", name) : tr("projectMemory.mergedSince", name));

// Why a fact is to be checked. Noyau marks the outdated ones itself and the agents correct them: nothing waits for a person.
function checkReason(fact) {
  if (fact.status === "expired") return tr("projectMemory.expired", day(fact.expiresAt));
  if (fact.status === "outdated") return fact.doubt.reasons.map(doubtLabel).join(" ");
  return tr("projectMemory.unproven");
}

function FactRow({ fact, canEdit, busyId, act }) {
  const [isEditing, setIsEditing] = useState(false);
  const isBusy = busyId === fact.id;
  const toCheck = fact.status !== "current";
  if (isEditing) return <li><FactForm start={fact} isBusy={isBusy} submitLabel={tr("common.save")} onCancel={() => setIsEditing(false)} onSubmit={async (change) => { if (await act(fact.id, `facts/${fact.id}/edit`, { kind: change.kind, text: change.text })) setIsEditing(false); }} /></li>;
  return (
    <li>
      <p className="nypm-text">{fact.isPinned && <AppIcon name="pin" size={13} aria-label={tr("projectMemory.pinned")} />}{fact.text}</p>
      <Meta fact={fact} />
      {toCheck && <small className="nypm-warning">{checkReason(fact)}</small>}
      {fact.request && <small className="nypm-warning">{tr("projectMemory.changeAsked", fact.request.by.name || tr("memoryRequest.agent"))}</small>}
      {canEdit && <div className="nypm-actions">
        {toCheck && <Button size="sm" variant="secondary" busy={isBusy} onClick={() => act(fact.id, `facts/${fact.id}/confirm`)}>{tr("projectMemory.confirm")}</Button>}
        <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => setIsEditing(true)}>{tr("common.edit")}</Button>
        <Button size="sm" variant="ghost" disabled={isBusy} title={tr("projectMemory.pinHint")} onClick={() => act(fact.id, `facts/${fact.id}/pin`, { isPinned: !fact.isPinned })}>{fact.isPinned ? tr("projectMemory.unpin") : tr("projectMemory.pin")}</Button>
        <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => act(fact.id, `facts/${fact.id}/archive`)}>{tr("common.archive")}</Button>
      </div>}
    </li>
  );
}

function ProposalRow({ item, facts, busyId, act }) {
  const [isEditing, setIsEditing] = useState(false);
  const isBusy = busyId === item.id;
  const replaced = replacedBy(facts, item.key);
  const acceptLabel = replaced ? tr("projectMemory.replace") : tr("projectMemory.accept");
  const answer = (body) => act(item.id, `proposals/${item.id}`, body);
  return (
    <li>
      <Replaces fact={replaced} />
      {isEditing
        ? <FactForm start={item} isBusy={isBusy} submitLabel={acceptLabel} onCancel={() => setIsEditing(false)} onSubmit={(change) => answer({ ...change, isAccepted: true, replaces: replaced?.id })} />
        : <>
          <p className="nypm-text">{item.text}</p>
          <span className="nypm-line"><Chip>{KIND_LABELS[item.kind]()}</Chip>{item.why && <small className="nypm-meta">{item.why}</small>}</span>
          <details className="nypm-source"><summary>{[item.source.agent || tr("memoryRequest.agent"), item.source.at && day(item.source.at), `${item.source.notes} ${trPlural(item.source.notes, "projectMemory.note", "projectMemory.notes")}`].filter(Boolean).join(" · ")}</summary><p>{item.source.excerpt}</p></details>
          <div className="nypm-actions">
            <Button size="sm" variant="secondary" busy={isBusy} onClick={() => answer({ isAccepted: true, replaces: replaced?.id })}>{acceptLabel}</Button>
            <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => setIsEditing(true)}>{tr("common.edit")}</Button>
            <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => answer({ isAccepted: false })}>{tr("projectMemory.refuse")}</Button>
          </div>
        </>}
    </li>
  );
}

function ArchivedRow({ fact, facts, canEdit, busyId, act }) {
  const replaced = canEdit ? replacedBy(facts, fact.key, fact.visibility) : null;
  const isExpired = fact.expiresAt && Date.parse(fact.expiresAt) <= Date.now();
  return (
    <li>
      <p className="nypm-text">{fact.text}</p>
      <small className="nypm-meta">{[KIND_LABELS[fact.kind]?.(), relativeDate(Date.parse(fact.archivedAt)), fact.expiresAt && !isExpired && tr("projectMemory.until", day(fact.expiresAt))].filter(Boolean).join(" · ")}</small>
      {fact.reason === "outdated" && <small className="nypm-warning">{tr("projectMemory.archivedByNoyau")} {(fact.doubt?.reasons || []).map(doubtLabel).join(" ")}</small>}
      {isExpired && <small className="nypm-warning">{tr("projectMemory.expiredOn", day(fact.expiresAt))}</small>}
      <Replaces fact={replaced} />
      {canEdit && <div className="nypm-actions"><Button size="sm" variant="ghost" busy={busyId === fact.id} onClick={() => act(fact.id, `facts/${fact.id}/restore`, { replaces: replaced?.id })}>{replaced ? tr("projectMemory.replace") : tr("projectMemory.restore")}</Button></div>}
    </li>
  );
}

function Group({ title, hint, count, children }) {
  return <section className="nypm-group" aria-label={title}><header><h3>{title} <span>{count}</span></h3>{hint && <p>{hint}</p>}</header><ul className="nypm-rows">{children}</ul></section>;
}

export default function ProjectMemory({ project, api }) {
  const base = `/api/projects/${encodeURIComponent(project.id)}/memory`;
  const [data, setData] = useCachedView(`project-memory:${project.id}`, null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [showsAll, setShowsAll] = useState(false);
  const load = useCallback(() => api(base).then((next) => { setData(next); setError(""); }).catch((reason) => setError(reason.message)), [api, base, setData]);
  useEffect(() => {
    void load();
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [load]);

  const act = async (id, path, body = {}) => {
    setBusyId(id);
    try {
      await api(`${base}/${path}`, { method: "POST", body: JSON.stringify(body) });
      await load();
      return true;
    } catch (reason) {
      // The list may be older than what refused the change: show it as it is now, with the reason.
      await load();
      setError(reason.message);
      return false;
    } finally { setBusyId(""); }
  };

  if (!data) return error ? <Banner tone="error" action={<Button size="sm" onClick={load}>{tr("common.retry")}</Button>}>{error}</Banner> : <Skeleton kind="list" count={4} />;
  const { facts = [], archived = [], proposals = [], canEdit } = data;
  const current = facts.filter((fact) => fact.status === "current");
  const toCheck = facts.filter((fact) => fact.status !== "current");
  const shown = proposalsToShow(proposals, showsAll);
  const row = (fact) => <FactRow key={fact.id} fact={fact} canEdit={canEdit} busyId={busyId} act={act} />;
  return (
    <div className="nypm">
      <header className="nypm-head">
        <p>{tr("projectMemory.intro")}</p>
        {canEdit && !isAdding && facts.length > 0 && <Button variant="primary" onClick={() => setIsAdding(true)}>{tr("projectMemory.add")}</Button>}
      </header>
      {error && <Banner tone="error">{error}</Banner>}
      {isAdding && <div className="nypm-new"><FactForm isNew start={{}} facts={facts} isBusy={busyId === "new"} submitLabel={tr("projectMemory.add")} onCancel={() => setIsAdding(false)} onSubmit={async (fact) => { if (await act("new", "facts", fact)) setIsAdding(false); }} /></div>}
      {!facts.length && !proposals.length && !isAdding && <EmptyState icon={<AppIcon name="memory" size={20} />} title={tr("projectMemory.empty")} description={tr("projectMemory.emptyHint")} action={canEdit && <Button variant="primary" onClick={() => setIsAdding(true)}>{tr("projectMemory.add")}</Button>} />}
      {proposals.length > 0 && <Group title={tr("projectMemory.proposals")} hint={tr("projectMemory.proposalsHint")} count={proposals.length}>{shown.map((item) => <ProposalRow key={item.id} item={item} facts={facts} busyId={busyId} act={act} />)}</Group>}
      {proposals.length > shown.length && <Button className="nypm-more" onClick={() => setShowsAll(true)}>{tr("projectMemory.showAll", proposals.length)}</Button>}
      {toCheck.length > 0 && <Group title={tr("projectMemory.toCheck")} hint={tr("projectMemory.toCheckHint")} count={toCheck.length}>{toCheck.map(row)}</Group>}
      {KINDS.map((kind) => {
        const list = current.filter((fact) => fact.kind === kind).sort((a, b) => Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned)) || b.verifiedAt.localeCompare(a.verifiedAt));
        return list.length > 0 && <Group key={kind} title={GROUP_LABELS[kind]()} count={list.length}>{list.map(row)}</Group>;
      })}
      {archived.length > 0 && <details className="nypm-archive"><summary>{tr("projectMemory.archived", archived.length)}</summary><ul className="nypm-rows">{archived.map((fact) => <ArchivedRow key={fact.id} fact={fact} facts={facts} canEdit={canEdit} busyId={busyId} act={act} />)}</ul></details>}
    </div>
  );
}
