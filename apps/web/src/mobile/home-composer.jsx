// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { EngineLogo, hasEngineLogo } from "../engine-logo.jsx";
import { AppIcon } from "../app-icon.jsx";
import { LOCALE, tr } from "../i18n.js";
import { BottomSheet } from "./bottom-sheet.jsx";
import { useBackLayer } from "./use-back-layer.js";
import { launchThreads } from "../threads/launch-threads.js";
import { HOME_ENGINE_KEY, HOME_PROJECT_KEY, engineUsed, launchRequest, pickStored } from "./home-logic.js";

export const ENGINE_LABEL = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };
const store = () => { try { return localStorage; } catch { return null; } };
const save = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
const speech = () => (typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition : null);

function Check() {
  return <svg className="ny-home-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;
}

// Mockups 01/02: one-line request field above the bar; focused, it grows and shows the engine and project chips.
export function HomeComposer({ api, engines = ["claude"], quotas = [], projects = [], projectIcon, onLaunched, onOpenChange }) {
  const [text, setText] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [engine, setEngine] = useState(() => pickStored(store(), HOME_ENGINE_KEY, engines, engines[0] || "claude"));
  const [projectId, setProjectId] = useState(() => pickStored(store(), HOME_PROJECT_KEY, projects.map((item) => item.id), ""));
  const [sheet, setSheet] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dictating, setDictating] = useState(false);
  const field = useRef(null);
  const form = useRef(null);
  const open = expanded || Boolean(sheet);
  const project = projects.find((item) => item.id === projectId) || null;

  useEffect(() => { if (!engines.includes(engine) && engines[0]) setEngine(engines[0]); }, [engines.join(","), engine]);
  useEffect(() => { onOpenChange?.(open); }, [open]);
  useEffect(() => () => onOpenChange?.(false), []);
  // Annuler, back and Escape drop the draft; a tap outside only folds the field and keeps it.
  const cancel = () => { setText(""); setError(""); setExpanded(false); field.current?.blur(); };
  const fold = () => { setExpanded(false); field.current?.blur(); };
  useBackLayer(open && !sheet, cancel);

  const keepFocus = (event) => { if (event.pointerType === "mouse") event.preventDefault(); };
  const collapse = (event) => {
    // On iOS touch, tapping a button inside the form blurs the textarea with relatedTarget === null before click fires:
    // tapping outside is already handled by .ny-home-scrim (fold), so only collapse on blur when focus moved to an outside element.
    if (!event.relatedTarget || form.current?.contains(event.relatedTarget) || text.trim() || sheet) return;
    setExpanded(false);
  };
  const pickEngine = (id) => { setEngine(id); save(HOME_ENGINE_KEY, id); setSheet(""); field.current?.focus(); };
  const pickProject = (id) => { setProjectId(id); save(HOME_PROJECT_KEY, id); setSheet(""); field.current?.focus(); };

  async function send(event) {
    event?.preventDefault();
    if (!text.trim() || busy || !api) return;
    setBusy(true); setError("");
    const { created, errors } = await launchThreads(api, [launchRequest({ prompt: text, engine, projectId })]);
    setBusy(false);
    if (!created.length) { setError(errors[0]?.message || tr("common.couldNotStart")); return; }
    setText(""); setExpanded(false); field.current?.blur();
    onLaunched?.(created[0]);
  }

  function dictate() {
    const SR = speech();
    if (!SR || dictating) return;
    const rec = new SR();
    rec.lang = LOCALE === "en" ? "en-US" : LOCALE === "es" ? "es-ES" : LOCALE === "de" ? "de-DE" : "fr-FR";
    rec.interimResults = false;
    setDictating(true); setExpanded(true);
    rec.onresult = (result) => { const said = result.results?.[0]?.[0]?.transcript || ""; if (said) setText((value) => (value ? `${value} ${said}` : said)); };
    rec.onerror = () => setDictating(false);
    rec.onend = () => { setDictating(false); field.current?.focus(); };
    rec.start();
  }

  const used = (id) => engineUsed(quotas, id);
  const canDictate = Boolean(speech()) && !text.trim();
  return <>
    {open && !sheet && <div className="ny-home-scrim" aria-hidden="true" onClick={fold} />}
    <form ref={form} className={`ny-home-composer${open ? " open" : ""}`} onSubmit={send} onBlur={collapse} aria-label={tr("mobile.askAgent")}>
      {open && <div className="ny-home-composer-head"><span>{tr("mobile.askAgent")}</span><button type="button" className="ny-home-cancel" onPointerDown={keepFocus} onClick={cancel}>{tr("common.cancel")}</button></div>}
      <button type="button" className="ny-home-plus" aria-label={tr("common.new")} onPointerDown={keepFocus} onClick={() => { fold(); window.dispatchEvent(new CustomEvent("noyau:mobile-menu", { detail: { sheet: "new" } })); }}><AppIcon name="plus" size={22} /></button>
      <textarea ref={field} rows={open ? 2 : 1} value={text} placeholder={open ? "" : tr("mobile.askAgent2")} aria-label={tr("mobile.askAgent")} enterKeyHint="send"
        onFocus={() => setExpanded(true)} onChange={(event) => { setText(event.target.value); setError(""); }}
        onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) send(event); if (event.key === "Escape") cancel(); }} />
      {open && <div className="ny-home-chips">
        <button type="button" className="ny-home-chip" onPointerDown={keepFocus} onClick={() => setSheet("engine")} aria-label={tr("mobile.engine", ENGINE_LABEL[engine] || engine)}>
          {hasEngineLogo(engine) && <EngineLogo id={engine} size={18} />}<span>{ENGINE_LABEL[engine] || engine}</span><svg className="ny-home-caret" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>
        </button>
        {projects.length > 0 && <button type="button" className="ny-home-chip" onPointerDown={keepFocus} onClick={() => setSheet("project")} aria-label={tr("mobile.project", project?.name || tr("common.noProject"))}>
          <AppIcon name="folder" size={16} /><span>{project?.name || tr("common.noProject")}</span>
        </button>}
      </div>}
      {canDictate
        ? <button type="button" className={`ny-home-mic${dictating ? " live" : ""}`} aria-label={dictating ? tr("mobile.dictating") : tr("common.dictate")} onPointerDown={keepFocus} onClick={dictate}><AppIcon name="microphone" size={20} /></button>
        : (open || text.trim()) && <button type="submit" className="ny-home-send" aria-label={tr("common.send")} disabled={!text.trim() || busy} onPointerDown={keepFocus}>
          <AppIcon name="arrowUp" size={20} />
        </button>}
      {error && <p className="ny-home-error" role="alert">{error}</p>}
      {busy && <div className="ny-launch-progress" role="progressbar" aria-label={tr("common.creatingAgent")}><i /></div>}
    </form>
    <BottomSheet open={sheet === "engine"} onClose={() => setSheet("")} title={tr("common.engine")}>
      <div className="ny-sheet-list">
        {engines.map((id) => { const share = used(id); return <button type="button" key={id} className="ny-sheet-row" aria-pressed={id === engine} onClick={() => pickEngine(id)}>
          <span className="ny-sheet-row-icon">{hasEngineLogo(id) ? <EngineLogo id={id} size={20} /> : id.slice(0, 1).toUpperCase()}</span>
          <span className="ny-sheet-row-text"><b>{ENGINE_LABEL[id] || id}</b><small>{share == null ? tr("common.noReadingYet") : tr("mobile.quotaUsed", share)}</small></span>
          {id === engine && <Check />}
        </button>; })}
      </div>
    </BottomSheet>
    <BottomSheet open={sheet === "project"} onClose={() => setSheet("")} title={tr("common.project")}>
      <div className="ny-sheet-list">
        <button type="button" className="ny-sheet-row" aria-pressed={!projectId} onClick={() => pickProject("")}><span className="ny-sheet-row-icon"><AppIcon name="terminal" size={18} /></span><span className="ny-sheet-row-text"><b>{tr("common.noProject")}</b></span>{!projectId && <Check />}</button>
        {projects.map((item) => <button type="button" key={item.id} className="ny-sheet-row" aria-pressed={item.id === projectId} onClick={() => pickProject(item.id)}>
          <span className="ny-sheet-row-icon">{projectIcon ? projectIcon(item) : item.name?.slice(0, 1)}</span><span className="ny-sheet-row-text"><b>{item.name}</b></span>{item.id === projectId && <Check />}
        </button>)}
      </div>
    </BottomSheet>
  </>;
}
