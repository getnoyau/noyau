// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useState } from "react";
import { AppIcon } from "../../app-icon.jsx";
import { tr, trCount } from "../../i18n.js";
import { RefusedSaves, useRefusedSaves, withoutSecrets } from "../../ui/refused-saves.jsx";
import { Banner } from "../../ui/banner.jsx";
import { Button } from "../../ui/button.jsx";
import { EmptyState } from "../../ui/empty-state.jsx";
import { Skeleton } from "../../ui/skeleton.jsx";
import { CommentCard } from "./comment-card.jsx";
import { CommentLog } from "./comment-log.jsx";
import { ProjectBrowser } from "./project-browser.jsx";
import CommentRequestDialog from "./comment-request-dialog.jsx";
import { CommunitiesCard, NetworksCard, TopicsCard } from "./comment-settings.jsx";
import { goToPlace, shortDate } from "./comment-texts.js";
import "./comments.css";

const POLL_MS = 15_000;
const openAgentSettings = (sessionId) => window.dispatchEvent(new CustomEvent("noyau:edit-agent", { detail: { sessionId } }));
// Kept between visits: coming back shows the last state at once, then refreshes.
const cache = new Map();
const accountsCache = new Map();

function roundText({ endedAt, found, dropped, proposed = 0, sent = 0, isInterrupted }, asksPermission) {
  if (isInterrupted) return tr(asksPermission ? "comments.roundNobody" : "comments.roundInterrupted", shortDate(endedAt));
  if (sent > 0) return tr("comments.lastRoundWithSent", shortDate(endedAt), found, dropped, sent, proposed);
  return tr("comments.lastRound", shortDate(endedAt), found, dropped, proposed);
}

// "Comments" tab of a run whose playbook has the comments panel. runStatus: the run's own pause is the pause of everything here.
export default function CommentsPanel({ api, projectId, projectName = "", runStatus, onCount }) {
  const base = `/api/projects/${encodeURIComponent(projectId)}/comments`;
  const [view, setView] = useState(() => cache.get(projectId) || null);
  const [accountsData, setAccountsData] = useState(() => accountsCache.get(projectId) || null);
  const [error, setError] = useState("");
  const [asked, setAsked] = useState(null);
  const accept = useCallback((next) => { cache.set(projectId, next); setView(next); onCount?.(next.queue.length); }, [projectId, onCount]);
  const read = useCallback(() => api(base).then((next) => { accept(next); return true; }).catch((failure) => { setError(failure.message); return false; }), [api, base, accept]);
  const readAccounts = useCallback(() => api(`${base}/accounts`).then((next) => { accountsCache.set(projectId, next); setAccountsData(next); }).catch(() => {}), [api, base, projectId]);
  useEffect(() => {
    void read();
    void readAccounts();
    const refresh = () => { if (!document.hidden) void read(); };
    const timer = setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [read, readAccounts, runStatus]);
  const refused = useRefusedSaves();
  const { add: addRefused, settle: settleRefused } = refused;
  // name: what the form saves. Its refusal is kept apart, so that saving another form does not wipe it.
  // showError: puts the reason in the form itself, and answers whether that form is still open.
  // keepalive: on a phone, opening the post can put this page away before the request leaves.
  const onAction = useCallback(async (method, path, body = {}, { name = "", secrets = [], showError = null } = {}) => {
    setError("");
    try {
      accept(await api(`${base}${path}`, { method, body: JSON.stringify(body), keepalive: true }));
      settleRefused(path);
      if (path.startsWith("/senders/")) void readAccounts();
      return true;
    } catch (failure) {
      await read();
      if (showError?.(withoutSecrets(failure.message, secrets))) settleRefused(path);
      else if (name) addRefused({ id: path, name, reason: failure.message, secrets }); else setError(failure.message);
      return false;
    }
  }, [api, base, accept, read, readAccounts, addRefused, settleRefused]);
  if (!view) return error ? <Banner tone="error">{error}</Banner> : <Skeleton kind="panel" />;
  const labels = Object.fromEntries(view.networks.map((network) => [network.id, network.label]));
  const isAnyOn = view.networks.some((network) => network.isOn);
  const settledKey = `${view.queue.map((card) => card.id).join()}:${view.lastRound?.id || ""}`;
  return <div className="cmt-panel" data-testid="comments-panel">
    <RefusedSaves saves={refused} />
    {error && <Banner tone="error">{error}</Banner>}
    {(view.lockedTabs || []).map((tab) => <Banner key={tab.id} tone="warning" action={<Button size="sm" onClick={() => onAction("POST", `/cards/${encodeURIComponent(tab.id)}/tab-closed`)}>{tr("comments.iClosedTab")}</Button>}>
      {tr("comments.lockedTabBanner", labels[tab.network] || tab.network, tab.title || tab.url)}
    </Banner>)}
    {view.round?.nextAt && (view.round.asksPermission || view.round.asksPlan) && <Banner tone="warning" action={<Button size="sm" onClick={() => (!view.round.asksPermission ? goToPlace("agents") : view.round.agentSessionId ? openAgentSettings(view.round.agentSessionId) : goToPlace("automations"))}>{tr("comments.changeThat")}</Button>}>
      {tr(view.round.asksPermission ? "comments.nextNeedsYou" : "comments.nextNeedsPlan", shortDate(view.round.nextAt))}
    </Banner>}
    <section className="cmt-queue" aria-label={tr("comments.readyToSend")}>
      <header>
        <h3>{view.queue.length ? trCount(view.queue.length, "comments.waitingOne", "comments.waitingMany") : tr("comments.readyToSend")}</h3>
        <p className="cmt-why">{view.isRoundOpen ? tr("comments.roundRunning") : view.lastRound ? roundText(view.lastRound, view.round?.asksPermission) : tr("comments.howItWorks")}</p>
      </header>
      {view.queue.map((card) => <CommentCard key={card.id} card={card} networkLabel={labels[card.network]} onAction={onAction} onProblem={setError} />)}
      {!view.queue.length && <EmptyState icon={<AppIcon name="chat" size={20} />} title={tr(isAnyOn ? "comments.nothingWaits" : "comments.noNetwork")} description={tr(isAnyOn ? "comments.nothingWaitsHelp" : "comments.noNetworkHelp")} />}
    </section>
    <ProjectBrowser api={api} projectId={projectId} version={view.networks.map((network) => `${network.handle}:${network.setup?.checkedAt || ""}`).join()} />
    <NetworksCard networks={view.networks} lastRound={view.lastRound} senders={view.senders} accountCandidates={accountsData?.accounts} socialView={accountsData?.socialView || null} onAction={onAction} onAsk={setAsked} />
    {asked && <CommentRequestDialog api={api} request={{ ...asked, project: { id: projectId, name: projectName }, sender: view.senders[asked.network.id], chromeWay: view.chromeWay, computerMissing: view.computerMissing, candidates: accountsData?.accounts?.[asked.network.id] || [] }} onClose={(isChanged) => { setAsked(null); if (isChanged) { void read(); void readAccounts(); } }} />}
    <TopicsCard topics={view.topics} onAction={onAction} />
    {view.networks.some((network) => network.id === "reddit" && network.isOn) && <CommunitiesCard communities={view.communities} onAction={onAction} />}
    <CommentLog api={api} base={base} labels={labels} version={settledKey} />
  </div>;
}
