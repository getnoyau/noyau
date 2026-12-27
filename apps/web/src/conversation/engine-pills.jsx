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

// "1M", "272k": the context size, short enough to sit on the model's line.
function contextNote(tokens) {
  if (!tokens) return "";
  return tokens >= 1_000_000 ? `${Math.round(tokens / 100_000) / 10}M` : `${Math.round(tokens / 1000)}k`;
}

// Composer pills: the model (engine logo + short name) and, when the model has levels, its reasoning.
export function EnginePills({ session, api, engines = [], onEngineSwitch }) {
  const { technical } = usePersona();
  const { available, options, load, setOptions } = useEngineOptions(session, api);
  const [menu, setMenu] = useState("");
  const [shownEngine, setShownEngine] = useState(session.assistant);
  const [dialog, setDialog] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [favorites, setFavorites] = useState(() => readFavoriteModels());
  const modelAnchor = useRef(null);
  const effortAnchor = useRef(null);
  const owner = session.canEdit !== false;
  const accounts = useClaudeAccounts(api, available && owner && session.assistant === "claude");
  useEffect(() => { setMenu(""); setError(""); }, [session.id]);
  useEffect(() => { if (menu === "model") setShownEngine(session.assistant); }, [menu, session.assistant]);
  if (!available || !options?.models?.length) return null;
  const current = options.current || {};
  const models = options.models;
  const { entry, efforts, defaultEffort } = modelEfforts(options, current.model);
  const working = session.agentStatus?.state === "working";
  const shownEffort = current.effort || defaultEffort || efforts[0];
  const effortIndex = Math.max(0, efforts.indexOf(shownEffort));
  // The account stays out of the pill; the menu names it when there is a choice.
  const severalAccounts = (accounts || []).filter((item) => item.connected !== false && item.enabled !== false && !item.duplicateOf).length > 0;
  const account = session.assistant === "claude" && severalAccounts ? accountName(accounts, current.accountId) : null;
  const modelLabel = current.label || tr("common.default");
  const running = session.usage?.model;
  const differsNote = current.differs ? tr("engine.runningNotChosen", current.label, current.chosenLabel) : "";
  const cards = onEngineSwitch && engines.length > 1 ? engines.filter((item) => item.id === session.assistant || options.catalogs?.[item.id]?.models?.length) : [];
  const card = (id) => engines.find((item) => item.id === id);
  const tab = cards.some((item) => item.id === shownEngine) ? shownEngine : session.assistant;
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
  // One line per model: the description moves to the tooltip, developers keep the context size inline.
  const row = (engine, item, active, onPick, title) => {
    const context = technical ? contextNote(item?.contextTokens) : "";
    return (
      <button type="button" role="menuitemradio" key={`${engine}-${item?.id || "default"}`} aria-checked={active} className="ny-dropup-item ny-dropup-model" title={item?.note ? tr(item.note) : undefined} disabled={busy || (engine === session.assistant && blocked(item))} onClick={onPick}>
        <span className="ny-dropup-label">{title}</span>
        <span className="ny-dropup-check">
          {context && <small className="ny-dropup-hint">{context}</small>}
          {item?.id && star(engine, item)}
          {active ? <AppIcon name="check" size={14} /> : <span className="ny-dropup-check-space" />}
        </span>
      </button>
    );
  };
  const tabList = tab === session.assistant ? models : options.catalogs?.[tab]?.models || [];
  const title = [
    tr(technical ? "engine.modelPillTitle" : "engine.modelPillTitlePlain"),
    differsNote || (session.assistant !== "claude" && running && running !== current.model ? tr("engine.runningModel", running) : null),
  ].filter(Boolean).join("\n");

  return <>
    <span className="composer-pill-wrap" ref={modelAnchor}>
      <button type="button" className="agent-chat-tool composer-pill engine-chip" aria-haspopup="menu" aria-expanded={menu === "model"} aria-label={[tr("engine.modelEffort2", modelLabel), differsNote].filter(Boolean).join(". ")} title={title} onClick={() => setMenu(menu === "model" ? "" : "model")}>
        <EngineMark id={session.assistant} size={14} />
        <span>{modelLabel}</span>
        {current.differs && <i className="engine-chip-differs" aria-hidden="true" />}
      </button>
    </span>
    <DropUp anchor={modelAnchor} open={menu === "model"} onClose={close} label={tr("common.model")} width={320} className="ny-dropup-models">
      {cards.length > 1 ? (
        <div className="ny-dropup-engines">
          {cards.map((item) => (
            <button type="button" role="menuitem" key={item.id} aria-pressed={item.id === tab} aria-label={tr("engine.modelsOf", item.label)} title={item.label} className={item.id === tab ? "on" : ""} onClick={() => setShownEngine(item.id)}>
              <EngineMark id={item.id} size={14} />
              <span className="ny-dropup-engine-name">{item.label}</span>
              {item.used != null && <small className={item.used >= 85 ? "high" : ""}>{`${item.used}%`}</small>}
            </button>
          ))}
        </div>
      ) : <p className="ny-dropup-title"><EngineMark id={session.assistant} size={14} />{card(session.assistant)?.label || session.assistant}{quotaNote(card(session.assistant))}</p>}
      {tab !== session.assistant && <p className="ny-dropup-note">{tr("engine.switchEngineHint", card(tab)?.label || tab)}</p>}
      {differsNote && tab === session.assistant && <p className="ny-dropup-note">{differsNote}</p>}
      <div className="ny-dropup-list">
        {tab === session.assistant && row(session.assistant, null, !current.model, () => pickModel(null), `${tr("common.default")}${options.defaults?.label ? ` · ${models.find((item) => item.id === options.defaults?.modelId)?.label || options.defaults.label}` : ""}`)}
        {ordered(tab, tabList).map((item) => tab === session.assistant
          ? row(tab, item, current.model === item.id, () => pickModel(item), item.label)
          : row(tab, item, false, () => void switchTo(tab, item), item.label))}
      </div>
      {working && blocked(entry) && <p className="ny-dropup-note">{tr("engine.agentWorkingCanChangeOnce")}</p>}
      {error && <p className="ny-dropup-note" role="alert">{error}</p>}
      <div className="ny-dropup-sep" />
      <button type="button" role="menuitem" className="ny-dropup-item ny-dropup-more" onClick={() => { close(); setDialog(true); }}>
        <span className="ny-dropup-label">{tr(owner && session.assistant === "claude" ? "engine.moreOptionsAccount" : "engine.moreOptions")}{account && <small className="ny-dropup-account">{account}</small>}</span>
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
