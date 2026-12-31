// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";
import { lazyComponent } from "../lazy-component.jsx";
import { Skeleton } from "../ui/skeleton.jsx";
import { AppIcon } from "../app-icon.jsx";
import { noyauConfirm, noyauAlert } from "../dialog-host.jsx";
import { tr } from "../i18n.js";
import { cachedView, storeView } from "./view-cache.js";
import { profileCacheKey } from "./profile.js";
import { api } from "./api.js";
import { Banner } from "../ui/banner.jsx";
import { Button } from "../ui/button.jsx";
import { Card } from "../ui/card.jsx";
import { Tabs } from "../ui/tabs.jsx";
import { consumerLabel, ResourcesOverview } from "./resources-overview.jsx";
import { levelOf } from "./resources-math.js";
import "./resources-panel.css";

// Downloaded when the storage tab opens, behind the same skeleton it shows while its data loads.
const StorageDetails = lazyComponent(() => import("../storage-details.jsx"), "StorageDetails", <Skeleton kind="rows" count={5} />);

function formatMb(value) {
  if (value === null || value === undefined) return "—";
  return value >= 1024 ? tr("common.gb", (value / 1024).toFixed(1)) : tr("common.mb", value);
}

function ResourceGauge({ label, percent, detail, warn = 70, alert = 85 }) {
  const value = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null;
  return (
    <div className={`resource-gauge ${levelOf(value, warn, alert)}`} title={detail}>
      <span className="resource-gauge__label">{label}</span>
      <b>{value === null ? "—" : `${value}%`}</b>
      <i className="resource-gauge__bar"><i style={{ width: `${value ?? 0}%` }} /></i>
    </div>
  );
}

// phone: the title sits above the card, like the other sections of the phone home.
export function ResourcesPanel({ onOpen, onSessionsChanged, hardware = null, phone = false }) {
  // Last known reading shown right away; the fresh one replaces it as soon as it arrives.
  const [data, setData] = useState(() => cachedView("resources"));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [tab, setTab] = useState("cpu");
  const [killing, setKilling] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(profileCacheKey("resources-open")) === "1"; } catch { return false; }
  });

  useEffect(() => {
    let disposed = false;
    let timer = null;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        try {
          const next = await api("/api/system/resources");
          // An incomplete payload must not take the whole home screen down.
          if (!disposed && next?.cpu && next?.memory) { setData(next); storeView("resources", next); setError(""); }
        } catch (reason) {
          if (!disposed) setError(reason.message);
        }
      }
      if (!disposed) timer = setTimeout(tick, 8000);
    };
    tick();
    return () => { disposed = true; clearTimeout(timer); };
  }, [refreshKey]);

  async function kill(item) {
    const label = item.projectName ? `${item.name} (${item.projectName})` : item.name;
    const launched = (item.detachedApps || []).filter((app) => !app.gui);
    const spared = (item.detachedApps || []).filter((app) => app.gui);
    const message = item.kind === "session"
      ? [
        tr("app.archiveKillProcesses", label, item.processes, formatMb(item.rssMb)),
        launched.length ? tr("app.alsoClosedStartedAgent", launched.map((app) => `${app.name} ${formatMb(app.rssMb)}`).join(", ")) : "",
        spared.length ? tr("app.keptGraphicalApps", spared.map((app) => `${app.name} ${formatMb(app.rssMb)}`).join(", ")) : "",
        tr("app.agentCanRestoredArchivedAgents"),
      ].filter(Boolean).join("\n\n")
      : tr("app.killPidProcessesSessionOutside", label, item.pid, item.processes, formatMb(item.rssMb));
    if (!await noyauConfirm(message)) return;
    setKilling(item.id);
    try {
      const body = item.kind === "session" ? { sessionId: item.id } : { pid: item.pid };
      const result = await api("/api/system/resources/kill", { method: "POST", body: JSON.stringify(body) });
      const freed = item.rssMb + (item.detachedApps || []).filter((app) => !app.gui).reduce((total, app) => total + app.rssMb, 0);
      setStatus(tr("app.closedFreed", result.name, formatMb(freed)));
      setData((current) => current && { ...current, agents: current.agents.filter((a) => a.id !== item.id) });
      if (item.kind === "session") {
        window.dispatchEvent(new Event("noyau:archives"));
        onSessionsChanged?.();
      }
      setTimeout(() => setRefreshKey((k) => k + 1), 3000);
    } catch (reason) {
      noyauAlert(reason.message);
    } finally {
      setKilling("");
    }
  }

  function toggle(event) {
    const next = event.currentTarget.open;
    setOpen(next);
    try { localStorage.setItem(profileCacheKey("resources-open"), next ? "1" : "0"); } catch {}
  }

  async function optimize(event, focus = null) {
    event.preventDefault();
    event.stopPropagation();
    setBusy(true);
    setStatus("");
    try {
      const result = await api("/api/system/resources/optimize", { method: "POST", body: JSON.stringify(focus ? { focus } : {}) });
      setStatus(result.reused ? tr("app.snapshotSent") : tr("app.agentStarted"));
      if (result.agentId) setTimeout(() => onOpen?.(result.agentId), 1200);
    } catch (reason) {
      setStatus(reason.message);
    } finally {
      setBusy(false);
    }
  }

  const formatResourceHint = (hint) => {
    const v = hint?.vars || {};
    switch (hint?.key) {
      case "disk": return tr("app.diskGbFree", v.percent, v.availableGb);
      case "ram_high": return tr("app.ramMbFree", v.percent, v.availableMb);
      case "ram_medium": return tr("app.ram2", v.percent);
      case "swap": return tr("app.swapUsedMb", v.usedMb);
      case "load": return tr("app.5mLoadCores", v.load, v.cores);
      case "cpu": return tr("app.cpu2", v.percent);
      case "hog": return tr("app.usingCore", v.prefix, v.name, v.percent);
      case "heavy_agents": return v.count > 1 ? tr("app.agents15GbRam", v.count) : tr("app.agent15GbRam", v.count);
      case "gpu": return tr("app.at", v.name, v.percent);
      case "docker": return tr("app.dockerGbAcrossContainers", v.gb, v.count);
      default: return hint?.text || "";
    }
  };
  const memory = data?.memory;
  const gpus = data?.gpus || [];
  const hints = (data?.hints || []).map((hint) => ({ ...hint, label: formatResourceHint(hint) }));
  const worst = hints.some((h) => h.level === "high") ? "high" : hints.some((h) => h.level === "medium") ? "medium" : hints.length ? "low" : "";
  const rows = (tab === "ram" ? data?.topMemory : tab === "agents" ? data?.agents : tab === "swap" ? data?.topSwap : data?.topCpu) || [];
  const maxSwap = Math.max(1, ...rows.map((r) => r.swapMb || 0));
  const maxCpu = Math.max(100, ...rows.map((r) => r.cpuPercent || 0));
  const maxRss = Math.max(1, ...rows.map((r) => r.rssMb || 0));
  // The integrated Xe only drives the display: only the Xe Max stays in the banner, an alert still flags a high load.
  const summaryGpus = gpus.length > 1 ? gpus.filter((gpu) => !/iris xe(?! max)/i.test(gpu.name)) : gpus;
  const gpuShort = (name) => name.replace(/Graphics/i, "").replace(/Iris Xe/i, "Xe").trim() || "GPU";

  const isUnread = Boolean(error) && !data;
  const optimizeButton = (
    <Button variant={phone ? "ghost" : "secondary"} size="sm" className="nyres-optimize" onClick={optimize} busy={busy} disabled={!data} title={tr("app.agentAnalyzesSuggestsOptimizationsStops")}>{status || tr("app.optimize")}</Button>
  );
  const card = (
    <Card className="resources-panel" title={phone ? undefined : tr("app.resources")} actions={phone ? null : optimizeButton}>
      {/* The card keeps its height in every state, so that nothing under the finger moves when the server leaves or comes back. */}
      <div className={`nyres-body${isUnread ? " is-unread" : ""}`}>
        <ResourcesOverview data={data} hardware={hardware} />
        {isUnread && <Banner tone="error" title={tr("resources.unreadable")}>{error}</Banner>}
      </div>
        <details className="nyres-details" open={open} onToggle={toggle}>
          <summary>
            <span className="resources-chevron" aria-hidden="true">›</span>
            {tr("common.details")}
            {worst && <em className={`resources-alert-dot ${worst}`} title={hints.map((h) => h.label).join("\n")}>{hints.length}</em>}
            {error && data && <small className="nyres-stale" role="status" title={tr("resources.stale")}>{tr("resources.stale")}</small>}
          </summary>
          {/* Always the same box: Safari lays the whole row out again, and moves the page, when its content is replaced. */}
          <div className="resources-detail">{data ? <>
          {hints.length > 0 && (
            <ul className="resource-hints">
              {hints.map((hint) => <li key={hint.text} className={hint.level}>{hint.label}</li>)}
            </ul>
          )}
          {(memory.swapTotalMb > 0 || summaryGpus.length > 0) && (
            <div className="resource-gauges">
              {memory.swapTotalMb > 0 && <ResourceGauge label={tr("app.swap")} percent={memory.swapPercent} detail={`${formatMb(memory.swapUsedMb)} / ${formatMb(memory.swapTotalMb)}`} warn={50} alert={75} />}
              {summaryGpus.map((gpu) => (
                <ResourceGauge key={gpu.id} label={gpuShort(gpu.name)} percent={gpu.busyPercent} detail={`${gpu.name}${gpu.freqMhz ? ` · ${gpu.freqMhz}/${gpu.maxFreqMhz} MHz` : ""}`} />
              ))}
            </div>
          )}
          <div className="resources-detail__bar">
            <Tabs label={tr("common.details")} value={tab} onChange={setTab} items={[["cpu", tr("app.topCpu")], ["ram", tr("app.topRam")], ["swap", tr("app.swap")], ["agents", tr("app.aiSessions")], ["storage", tr("common.storage")]].map(([value, label]) => ({ value, label }))} />
            <small>{data.processCount}{" "}{tr("app.processes2")}{" "}{data.cpu.cores}{" "}{tr("app.threadsLoad")}{" "}{data.cpu.loadAvg[0]}</small>
          </div>
          {tab === "swap" && (
            <div className="resource-swap-help">
              <p>
                <b>{formatMb(memory.swapUsedMb)}</b> / {formatMb(memory.swapTotalMb)}{" "}{tr("app.usedSwappiness")}{" "}{memory.swappiness ?? "?"}
                <button type="button" className="resources-optimize" onClick={(event) => optimize(event, "swap")} disabled={busy}><AppIcon name="settings" size={15}/>{" "}{tr("app.optimizeSwap")}</button>
              </p>
            </div>
          )}
          {tab === "storage" && <StorageDetails api={api}/>}
          <div className="resource-table" role="table" style={tab === "storage" ? { display: "none" } : undefined}>
            <div className={`resource-row head ${tab === "agents" ? "with-action" : ""}`} role="row"><span>{tab === "agents" ? tr("app.session") : tr("app.processes")}</span><span>{tab === "swap" ? tr("app.swap") : "CPU"}</span><span>{tr("app.ram")}</span>{tab === "agents" && <span />}</div>
            {rows.slice(0, tab === "agents" ? 20 : tab === "swap" ? 10 : 6).map((item) => (
              <div className={`resource-row ${tab === "agents" ? "with-action" : ""} ${item.kind === "external" ? "external" : ""}`} role="row" key={item.id || item.pid} title={item.command || item.name}>
                <span className="resource-row__name">
                  <b>{item.kind === "vm" ? consumerLabel({ kind: "vm", name: item.vmName }) : item.name}</b>
                  <small>
                    {tab === "agents"
                      ? [item.projectName ? ` ${item.projectName}` : item.kind === "session" ? tr("common.noProject") : null, item.assistant, `${item.processes} proc.`].filter(Boolean).join(" · ")
                      : item.agentName || `pid ${item.pid}`}
                  </small>
                  {tab === "agents" && item.detachedApps?.length > 0 && (
                    <small className="resource-row__launched" title={tr("app.processesStartedAgentDetachedSession")}>
                      {tr("app.started")}{" "}{item.detachedApps.slice(0, 3).map((app) => `${app.name} ${formatMb(app.rssMb)}${app.gui ? " " : ""}`).join(" · ")}
                    </small>
                  )}
                </span>
                {tab === "swap" ? (
                  <span className="resource-row__metric">
                    <i className="swap" style={{ width: `${(item.swapMb / maxSwap) * 100}%` }} />
                    <em>{formatMb(item.swapMb)}</em>
                  </span>
                ) : (
                  <span className="resource-row__metric">
                    <i className={levelOf(item.cpuPercent, 50, 90)} style={{ width: `${Math.min(100, (item.cpuPercent / maxCpu) * 100)}%` }} />
                    <em>{item.cpuPercent}%</em>
                  </span>
                )}
                <span className="resource-row__metric">
                  <i className="ram" style={{ width: `${(item.rssMb / maxRss) * 100}%` }} />
                  <em>{formatMb(item.rssMb)}</em>
                </span>
                {tab === "agents" && (
                  item.killable ? (
                    <button type="button" className="resource-kill" onClick={() => kill(item)} disabled={killing === item.id} title={item.kind === "session" ? tr("app.archiveKillAllProcesses") : tr("app.killSessionOutsideNoyau")}>
                      {killing === item.id ? "…" : item.kind === "session" ? tr("common.archive") : tr("app.kill")}
                    </button>
                  ) : <span className="resource-kill-locked" title={tr("app.baseAgentAnotherProfile")}><AppIcon name="lock" size={14}/></span>
                )}
              </div>
            ))}
            {tab === "agents" && rows.length === 0 && <p className="resource-empty">{tr("app.noAiSessionDetected")}</p>}
            {tab === "swap" && rows.length === 0 && <p className="resource-empty">{tr("app.noNotableProcessSwap")}</p>}
          </div>
          </> : isUnread ? <p className="nyres-none">{tr("resources.unreadable")}</p> : <Skeleton kind="rows" count={3} />}</div>
        </details>
    </Card>
  );
  if (!phone) return card;
  return (
    <section className="mobile-home-section">
      <div className="mobile-home-section-head"><h2>{tr("app.resources")}</h2>{optimizeButton}</div>
      {card}
    </section>
  );
}
