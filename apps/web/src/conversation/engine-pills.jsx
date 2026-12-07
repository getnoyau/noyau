// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { EngineMark } from "../engine-mark.jsx";
import { noyauConfirm } from "../dialog-host.jsx";
import { usePersona } from "../use-persona.js";
import { EngineDialog, effortLabel, liveModelSwitch, modelEfforts, readFavoriteModels, toggleFavoriteModel, useEngineOptions } from "../engine-controls.jsx";
import { DropUp, LevelGauge } from "./composer-dropup.jsx";

// One fetch of the Claude accounts per page: the pill names the account only when there are several.
let accountsCache = null;
function useClaudeAccounts(api, enabled) {
  const [accounts, setAccounts] = useState(() => (enabled ? accountsCache?.list || null : null));
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    if (!accountsCache || Date.now() - accountsCache.at > 60_000) accountsCache = { at: Date.now(), list: null, pending: api("/api/claude-accounts").then((result) => result.accounts || []).catch(() => []) };
    (accountsCache.list ? Promise.resolve(accountsCache.list) : accountsCache.pending).then((list) => { accountsCache.list = list; if (live) setAccounts(list); });
    return () => { live = false; };
  }, [enabled]);
  return accounts;
}

function accountName(accounts, accountId) {
  const usable = (accounts || []).filter((item) => item.connected !== false && item.enabled !== false && !item.duplicateOf);
  if (!usable.length) return null;
  if (!accountId) return tr("common.primaryAccount");
  return accounts.find((item) => item.id === accountId)?.name || null;
}

function quotaNote(card) {
  if (!card || card.used == null) return null;
  return <small className={card.used >= 85 ? "high" : ""}>{tr("engine.used", card.used)}</small>;
}

// Composer pills: the model (engine logo + short name) and, when the model has levels, its reasoning.
export function EnginePills({ session, api, engines = [], onEngineSwitch }) {
  const { technical } = usePersona();
  const { available, options, load, setOptions } = useEngineOptions(session, api);
  const [menu, setMenu] = useState("");
  const [dialog, setDialog] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [favorites, setFavorites] = useState(() => readFavoriteModels());
  const modelAnchor = useRef(null);
  const effortAnchor = useRef(null);
  const owner = session.canEdit !== false;
  const accounts = useClaudeAccounts(api, available && owner && session.assistant === "claude");
  useEffect(() => { setMenu(""); setError(""); }, [session.id]);
  if (!available || !options?.models?.length) return null;
  const current = options.current || {};
  const models = options.models;
  const { entry, efforts, defaultEffort } = modelEfforts(options, current.model);
  const working = session.agentStatus?.state === "working";
  const shownEffort = current.effort || defaultEffort || efforts[0];
  const effortIndex = Math.max(0, efforts.indexOf(shownEffort));
  const account = session.assistant === "claude" ? accountName(accounts, current.accountId) : null;
  const severalAccounts = (accounts || []).filter((item) => item.connected !== false && item.enabled !== false && !item.duplicateOf).length > 0;
  const modelLabel = current.label || tr("common.default");
  const running = session.usage?.model;
  const cards = onEngineSwitch && engines.length > 1 ? engines : [];
  const card = (id) => engines.find((item) => item.id === id);
  const favKey = (engine, id) => `${engine}:${id}`;
  const ordered = (engine, list) => [...list.filter((item) => favorites.includes(favKey(engine, item.id))), ...list.filter((item) => !favorites.includes(favKey(engine, item.id)))];
  const close = () => setMenu("");

  async function choose(body) {
    setBusy(true); setError("");
    try {
      await api(`/api/sessions/${encodeURIComponent(session.id)}/engine-options`, { method: "POST", body: JSON.stringify(body) });
      await load();
      close();
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }
  const pickModel = (item) => {
    const keep = item ? (item.efforts.includes(current.effort) ? current.effort : item.defaultEffort) : null;
    void choose({ model: item?.id || null, effort: keep || null });
  };
  async function switchTo(engine, item) {
    const label = card(engine)?.label || engine;
    if (!await noyauConfirm(tr("engine.switchEngineConfirm", label, item.label), { confirmLabel: tr("common.switch2", label) })) return;
    close();
    onEngineSwitch?.(engine, { model: item.id, effort: item.defaultEffort || null });
  }
  const blocked = (item) => working && !liveModelSwitch(session, { model: item?.id || null, composedDefault: Boolean(entry?.composed) });
  const star = (engine, item) => {
    const on = favorites.includes(favKey(engine, item.id));
    const toggle = (event) => { event.stopPropagation(); event.preventDefault(); setFavorites((list) => toggleFavoriteModel(list, favKey(engine, item.id))); };
    return <span role="button" tabIndex={-1} className={`ny-dropup-star${on ? " active" : ""}`} aria-label={tr(on ? "engine.removeFavoriteModel" : "engine.pinFavoriteModel")} title={tr(on ? "engine.removeFavoriteModel" : "engine.pinFavoriteModel")} onClick={toggle}>★</span>;
  };
  const row = (engine, item, active, onPick, title) => (
    <button type="button" role="menuitemradio" key={`${engine}-${item?.id || "default"}`} aria-checked={active} className="ny-dropup-item" disabled={busy || (engine === session.assistant && blocked(item))} onClick={onPick}>
      <span>{title}</span>
      <span className="ny-dropup-check">{item?.id && star(engine, item)}{active ? <AppIcon name="check" size={14} /> : <span style={{ width: 14 }} />}</span>
      {item?.note && <small>{tr(item.note)}{technical && item.contextTokens ? ` · ${tr("engine.kContext", Math.round(item.contextTokens / 1000))}` : ""}</small>}
    </button>
  );
  const title = [
    tr(technical ? "engine.modelPillTitle" : "engine.modelPillTitlePlain"),
    running && running !== current.model ? tr("engine.runningModel", running) : null,
  ].filter(Boolean).join("\n");

  return <>
    <span className="composer-pill-wrap" ref={modelAnchor}>
      <button type="button" className="agent-chat-tool composer-pill engine-chip" aria-haspopup="menu" aria-expanded={menu === "model"} aria-label={tr("engine.modelEffort2", modelLabel)} title={title} onClick={() => setMenu(menu === "model" ? "" : "model")}>
        <EngineMark id={session.assistant} size={14} />
        <span>{modelLabel}{account && severalAccounts && <span className="composer-pill-account"> · {account}</span>}</span>
      </button>
    </span>
    <DropUp anchor={modelAnchor} open={menu === "model"} onClose={close} label={tr("common.model")} width={320}>
      <p className="ny-dropup-title"><EngineMark id={session.assistant} size={14} />{card(session.assistant)?.label || session.assistant}{quotaNote(card(session.assistant))}</p>
      {row(session.assistant, null, !current.model, () => pickModel(null), `${tr("common.default")}${options.defaults?.label ? ` · ${models.find((item) => item.id === options.defaults?.modelId)?.label || options.defaults.label}` : ""}`)}
      {ordered(session.assistant, models).map((item) => row(session.assistant, item, current.model === item.id, () => pickModel(item), item.label))}
      {cards.filter((item) => item.id !== session.assistant).map((other) => {
        const list = options.catalogs?.[other.id]?.models || [];
        if (!list.length) return null;
        return <React.Fragment key={other.id}>
          <div className="ny-dropup-sep" />
          <p className="ny-dropup-title"><EngineMark id={other.id} size={14} />{other.label}{quotaNote(other)}</p>
          {ordered(other.id, list).map((item) => row(other.id, item, false, () => void switchTo(other.id, item), item.label))}
        </React.Fragment>;
      })}
      {working && blocked(entry) && <p className="ny-dropup-note">{tr("engine.agentWorkingCanChangeOnce")}</p>}
      {error && <p className="ny-dropup-note" role="alert">{error}</p>}
      <div className="ny-dropup-sep" />
      <button type="button" role="menuitem" className="ny-dropup-item ny-dropup-more" onClick={() => { close(); setDialog(true); }}>
        <span>{tr(owner && session.assistant === "claude" ? "engine.moreOptionsAccount" : "engine.moreOptions")}</span>
        <span className="ny-dropup-check"><AppIcon name="sliders" size={14} /></span>
      </button>
    </DropUp>

    {efforts.length > 1 && <>
      <span className="composer-pill-wrap" ref={effortAnchor}>
        <button type="button" className="agent-chat-tool composer-pill effort-pill" aria-haspopup="menu" aria-expanded={menu === "effort"} aria-label={tr("engine.reasoningPill", effortLabel(shownEffort))} title={tr(technical ? "engine.reasoningEffort" : "engine.reasoningPlain")} onClick={() => setMenu(menu === "effort" ? "" : "effort")}>
          <LevelGauge index={effortIndex} count={efforts.length} />
          <span>{effortLabel(shownEffort)}</span>
        </button>
      </span>
      <DropUp anchor={effortAnchor} open={menu === "effort"} onClose={close} label={tr(technical ? "engine.reasoningEffort" : "engine.reasoningPlain")} width={240}>
        <p className="ny-dropup-title">{tr(technical ? "engine.reasoningEffort" : "engine.reasoningPlain")}</p>
        <button type="button" role="menuitemradio" aria-checked={!current.effort} className="ny-dropup-item" disabled={busy} onClick={() => void choose({ model: current.model || null, effort: null })}>
          <span>{tr("engine.effortAuto", effortLabel(defaultEffort || efforts[0]))}</span>
          <span className="ny-dropup-check">{!current.effort && <AppIcon name="check" size={14} />}</span>
        </button>
        {efforts.map((level, index) => (
          <button type="button" role="menuitemradio" key={level} aria-checked={current.effort === level} className="ny-dropup-item with-gauge" disabled={busy} onClick={() => void choose({ model: current.model || null, effort: level })}>
            <LevelGauge index={index} count={efforts.length} />
            <span>{effortLabel(level)}</span>
            <span className="ny-dropup-check">{current.effort === level && <AppIcon name="check" size={14} />}</span>
          </button>
        ))}
        {error && <p className="ny-dropup-note" role="alert">{error}</p>}
      </DropUp>
    </>}

    {dialog && <EngineDialog session={session} api={api} options={options} load={load} setOptions={setOptions} engines={engines} onEngineSwitch={onEngineSwitch} onClose={() => setDialog(false)} />}
  </>;
}
