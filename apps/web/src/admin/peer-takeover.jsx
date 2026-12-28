// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { LOCALE, tr, trKey } from "../i18n.js";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { Card } from "../ui/card.jsx";
import { SettingsRow } from "../ui/settings-row.jsx";
import { Switch } from "../ui/switch.jsx";

const when = (value) => new Date(value).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" });
const ENGINES = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };
const HELD = { comment: trKey("peer.held.comment"), reminder: trKey("peer.held.reminder"), workflow: trKey("peer.held.workflow") };

/** What this machine changed that the new active one never received. */
function Apart({ apart }) {
  if (!apart) return null;
  if (!apart.known) return <p className="ny-peer-note">{tr("peer.apart.unknown")}</p>;
  if (!apart.count && !apart.repositories.length) return <p className="ny-peer-note">{tr("peer.apart.none")}</p>;
  return <>
    {apart.count > 0 && <details className="ny-backup-list"><summary>{tr("peer.apart.files", apart.count)}</summary>
      <p className="ny-peer-note">{tr("peer.apart.folder")} <code>{apart.folder}</code></p>
      <ul>{apart.files.map((item) => <li key={`${item.repository || item.r}/${item.p}`}><span>{item.repository ? `${item.repository}/${item.p}` : item.p}</span><small>{tr(item.deleted ? "peer.apart.deleted" : item.copied ? (item.added ? "peer.apart.added" : "peer.apart.changed") : "peer.apart.listed")}{item.repository ? ` · ${tr("peer.apart.uncommitted")}` : ""}</small></li>)}</ul></details>}
    {apart.repositories.length > 0 && <details className="ny-backup-list"><summary>{tr("peer.apart.commits", apart.repositories.length)}</summary>
      <ul>{apart.repositories.map((item) => <li key={item.root}><span>{item.root}</span><small>{item.refs.map((ref) => ref.replace(/^refs\/(heads|tags)\//, "")).join(", ")}</small></li>)}</ul></details>}
  </>;
}

/** What the owner reads before pressing "Take over". */
function Confirm({ survey, busy, act, onClose }) {
  const [agreed, setAgreed] = useState(false);
  const [newest, setNewest] = useState(false);
  const { active, partial } = survey;
  const copy = newest && partial ? partial : survey.copy;
  const run = (path) => void act(`take${survey.groupId}`, `/takeover/${survey.groupId}${path}`, { body: { confirm: true, copy: copy?.name } }).then((value) => { if (value) onClose(value); });
  return <div className="ny-peer-step">
    <Banner tone="warning" title={tr(active.answers ? "peer.take.answers" : "peer.take.silent", active.name)}>{tr(active.answers ? "peer.take.answers.body" : "peer.take.silent.body", active.name)}</Banner>
    <dl className="ny-backup-facts">
      <div><dt>{tr("peer.take.copy")}</dt><dd>{copy ? when(copy.at) : tr("peer.take.noCopy")}</dd></div>
      {copy && <div><dt>{tr("peer.take.missing")}</dt><dd>{copy.failed ? tr("peer.take.missing.files", copy.failed) : tr("peer.take.missing.none")}</dd></div>}
      <div><dt>{tr("peer.take.signIns")}</dt><dd>{survey.engines.length ? tr("peer.take.signIns.missing", survey.engines.map((item) => ENGINES[item] || item).join(", ")) : tr("peer.take.signIns.all")}</dd></div>
    </dl>
    {partial && <SettingsRow className="ny-backup-row" label={tr("peer.take.partial")} hint={tr("peer.take.partial.hint", when(partial.at), partial.failed)}>
      <Switch label={tr("peer.take.partial")} checked={newest} onChange={setNewest} />
    </SettingsRow>}
    {survey.newer.length > 0 && <Banner tone="warning" title={tr("peer.take.newer")}>{survey.newer.map((item) => `${item.name} · ${when(item.at)}`).join(", ")}</Banner>}
    {copy && <p className="ny-peer-note">{tr("peer.take.replaces")}</p>}
    <SettingsRow className="ny-backup-row" label={tr("peer.take.agree", active.name)}>
      <Switch label={tr("peer.take.agree", active.name)} checked={agreed} onChange={setAgreed} />
    </SettingsRow>
    <div className="ny-backup-actions">
      <Button size="sm" variant="ghost" onClick={() => onClose(null)}>{tr("common.cancel")}</Button>
      {survey.ownData && <Button size="sm" disabled={!agreed} busy={busy === `take${survey.groupId}`} onClick={() => run("/resume")}>{tr("peer.take.own")}</Button>}
      {copy && <Button size="sm" variant="primary" disabled={!agreed} busy={busy === `take${survey.groupId}`} onClick={() => run("")}>{tr("peer.take.confirm")}</Button>}
    </div>
  </div>;
}

const UNAVAILABLE = { voters: trKey("peer.auto.needs.voters"), service: trKey("peer.auto.needs.service") };

/** Lets the computers of the group replace the active one without anyone, after the owner read what it costs. */
function Automatic({ auto, act, busy }) {
  const [asked, setAsked] = useState(false);
  const [unreached, setUnreached] = useState([]);
  const change = () => void act("auto", "/auto", { body: { on: !auto.on, confirm: true } }).then((value) => { if (value) { setAsked(false); setUnreached(value.unreached || []); } });
  return <>
    {auto.frozen && <Banner tone="error" title={tr("peer.auto.frozen")}>{tr("peer.auto.frozen.body")}</Banner>}
    {unreached.length > 0 && <Banner tone="warning" title={tr("peer.auto.unreached", unreached.join(", "))}>{tr("peer.auto.unreached.body")}</Banner>}
    <SettingsRow className="ny-backup-row" label={tr("peer.auto")} hint={tr(!auto.on && auto.reason ? UNAVAILABLE[auto.reason] : "peer.auto.hint")}>
      <Switch label={tr("peer.auto")} checked={auto.on} disabled={asked || (!auto.on && Boolean(auto.reason))} onChange={() => setAsked(true)} />
    </SettingsRow>
    {asked && <div className="ny-peer-step">
      {auto.on ? <Banner tone="warning" title={tr("peer.auto.off.title")}>{tr("peer.auto.off.body")}</Banner> : <>
        <Banner tone="warning" title={tr("peer.auto.freeze.title")}>{tr("peer.auto.freeze.body")}</Banner>
        <Banner tone="info" title={tr("peer.auto.third.title")}>{tr("peer.auto.third.body", auto.voters)}</Banner>
      </>}
      <div className="ny-backup-actions">
        <Button size="sm" variant="ghost" onClick={() => setAsked(false)}>{tr("common.cancel")}</Button>
        <Button size="sm" variant="primary" busy={busy === "auto"} onClick={change}>{tr(auto.on ? "peer.auto.off" : "peer.auto.on")}</Button>
      </div>
    </div>}
  </>;
}

/** Above the pairings: standing by, taking over, what a takeover left to decide. */
export function Takeover({ status, act, busy }) {
  const [survey, setSurvey] = useState(null);
  const [restart, setRestart] = useState(false);
  const { offers = [], standby, takeover, destinations, group, auto } = status;
  const ungrouped = !group && !standby && destinations.some((item) => item.role === "takeover" && !item.stopped);
  if (!offers.length && !standby && !takeover && !ungrouped && !auto) return null;
  const open = (groupId) => void act(`survey${groupId}`, `/takeover/${groupId}`).then((value) => value?.groupId && setSurvey(value));
  return <Card className="ny-backup-card" title={tr("peer.take.title")} description={tr(auto && !offers.length && !standby ? "peer.take.description.active" : "peer.take.description")}>
    <div className="ny-backup-body">
      {restart && <Banner tone="info" title={tr("peer.take.restart")}>{tr("peer.take.restart.body")}</Banner>}
      {takeover?.status === "failed" && <Banner tone="error" title={tr("peer.take.failed")} action={<Button size="sm" busy={busy === "retry"} onClick={() => void act("retry", "/takeover-retry", { body: {} }).then((value) => value && setRestart(true))}>{tr("peer.take.retry")}</Button>}>{tr("peer.take.failed.body", takeover.reason)}</Banner>}
      {takeover?.status === "unchanged" && <Banner tone="error" title={tr("peer.take.unchanged")} action={<Button size="sm" onClick={() => void act("dismiss", "/takeover-result", { method: "DELETE" })}>{tr("peer.take.dismiss")}</Button>}>{takeover.reason || tr("peer.take.unchanged.body")}</Banner>}
      {takeover?.status === "superseded" && <Banner tone="warning" title={tr("peer.take.superseded")} action={<Button size="sm" onClick={() => void act("dismiss", "/takeover-result", { method: "DELETE" })}>{tr("peer.take.dismiss")}</Button>}>{tr("peer.take.superseded.body")}</Banner>}
      {takeover?.status === "taken" && <>
        <Banner tone="success" title={tr("peer.take.done")} action={<Button size="sm" onClick={() => void act("dismiss", "/takeover-result", { method: "DELETE" })}>{tr("peer.take.dismiss")}</Button>}>{tr(takeover.automatic ? "peer.take.done.automatic" : "peer.take.done.body", when(takeover.copyAt))}</Banner>
        {takeover.held.length > 0 && <details className="ny-backup-list" open><summary>{tr("peer.held.title", takeover.held.length)}</summary>
          <ul>{takeover.held.map((item, index) => <li key={index}><span>{item.title || tr(HELD[item.kind])}</span><small>{tr(HELD[item.kind])}{item.at ? ` · ${when(item.at)}` : ""}</small></li>)}</ul></details>}
      </>}
      {standby && <>
        <Banner tone="warning" title={tr("peer.standby.title", standby.by)}>{tr("peer.standby.body", when(standby.since))}</Banner>
        <Apart apart={standby.apart} />
        {standby.apart?.skipped > 0 && <p className="ny-peer-note">{tr("peer.apart.skipped", standby.apart.skipped)}</p>}
        {standby.open ? <p className="ny-peer-note">{tr("peer.standby.opened")}</p>
          : <div className="ny-backup-actions"><Button size="sm" busy={busy === "standby"} onClick={() => void act("standby", "/standby/open", { body: {} })}>{tr("peer.standby.open")}</Button></div>}
      </>}
      {ungrouped && <Banner tone="info" title={tr("peer.group.offer")} action={<Button size="sm" variant="primary" busy={busy === "group"} onClick={() => void act("group", "/group", { body: {} })}>{tr("peer.group.allow")}</Button>}>{tr("peer.group.offer.body")}</Banner>}
      {auto && <Automatic auto={auto} act={act} busy={busy} />}
      {survey ? <Confirm survey={survey} busy={busy} act={act} onClose={(value) => { setSurvey(null); if (value && value.restarting !== undefined) setRestart(true); }} />
        : takeover?.status !== "failed" && offers.map((offer) => <SettingsRow className="ny-backup-row" key={offer.groupId} label={tr("peer.take.from", offer.active)} hint={offer.copy ? tr("peer.take.copyFrom", when(offer.copy.at)) : tr("peer.take.noCopy")}>
          <Button size="sm" busy={busy === `survey${offer.groupId}`} disabled={!offer.copy && !offer.standby} onClick={() => open(offer.groupId)}>{tr("peer.take.action")}</Button>
        </SettingsRow>)}
    </div>
  </Card>;
}
