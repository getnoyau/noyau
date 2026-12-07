// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import "./appearance.css";
import { ACCENTS, applyAppearance, currentAppearance, normalizeAppearance } from "./appearance.js";
import { tr } from "./i18n.js";
import { MenuSelect } from "./shell/menu-select.jsx";

// Profile theme and appearance. Each choice previews right away across the whole UI; nothing is saved before "Apply".
const lookOf = (profile) => ({ theme: profile?.theme || "noyau", appearance: normalizeAppearance(profile?.appearance) });
const sameLook = (a, b) => a.theme === b.theme && JSON.stringify(a.appearance) === JSON.stringify(b.appearance);
const paintDefault = (theme, appearance) => { applyAppearance(theme, appearance); try { localStorage.setItem("noyau:theme", theme); } catch { /* stockage optionnel */ } };

export default function AppearanceSettings({ profile, profiles = [], themes = [], api, onChanged, onSaved, paint = paintDefault }) {
  const [saved, setSaved] = useState(() => (profile ? lookOf(profile) : { theme: "noyau", appearance: currentAppearance() }));
  const [draft, setDraft] = useState(saved);
  const [source, setSource] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dirty = !sameLook(draft, saved);
  const live = useRef({ dirty, saved });
  live.current = { dirty, saved };
  const profileKey = JSON.stringify(profile ? lookOf(profile) : null);
  useEffect(() => {
    if (!profile) return;
    const next = lookOf(profile);
    setSaved(next);
    if (!live.current.dirty) setDraft(next);
  }, [profileKey]);
  // Leaving settings without applying restores the saved appearance.
  useEffect(() => () => { if (live.current.dirty) paint(live.current.saved.theme, live.current.saved.appearance); }, []);

  const preview = (next, from = null) => { setDraft(next); setSource(from); setError(""); paint(next.theme, next.appearance); };
  const look = draft.appearance;
  const update = (changes) => preview({ ...draft, appearance: { ...look, ...changes } }, source);
  const cancel = () => preview(saved);
  const apply = async () => {
    if (!profile?.id) { setSaved(draft); setSource(null); onSaved?.(); return; }
    setSaving(true); setError("");
    try {
      await api(`/api/profiles/${encodeURIComponent(profile.id)}`, { method: "PATCH", body: JSON.stringify({ theme: draft.theme, appearance: draft.appearance }) });
      setSaved(draft); setSource(null);
      onSaved?.();
      await onChanged?.();
    } catch (failure) { setError(failure.message); }
    finally { setSaving(false); }
  };
  const others = profiles.filter((item) => item.id !== profile?.id && !item.disabled && item.theme);
  const copyFrom = (id) => {
    const other = others.find((item) => item.id === id);
    // The setup profile is personal: copying a look never changes it.
    if (other) { const next = lookOf(other); preview({ ...next, appearance: { ...next.appearance, persona: look.persona } }, other.name); }
  };
  const custom = look.accent && !ACCENTS.includes(look.accent);
  const densities = [["compact", tr("common.compact")], ["comfortable", tr("appearance.comfortable")], ["spacious", tr("appearance.spacious")]];
  const widths = [["comfort", tr("appearance.standard")], ["wide", tr("appearance.wide")], ["full", tr("appearance.fullWidth")]];
  const personas = [["developer", tr("setup.presetDeveloper")], ["builder", tr("setup.presetBuilder")], ["team", tr("setup.presetTeam")]];
  const texts = [["small", tr("appearance.small")], ["default", tr("common.normal")], ["large", tr("appearance.large")]];

  return <>
    <article className="ny-theme-picker module-settings" aria-label={tr("common.theme")}><div><strong>{tr("common.theme")}</strong><small>{tr("appearance.darkLightCastleEachProfile")}</small></div>
      <div className="ny-theme-options" role="radiogroup" aria-label={tr("common.theme")}>
        {themes.map(({ id, label }) => <button type="button" key={id} role="radio" aria-checked={draft.theme === id} className={`ny-theme-option${draft.theme === id ? " active" : ""}`} data-preview={id} onClick={() => draft.theme !== id && preview({ ...draft, theme: id }, source)}>
          <span className="ny-theme-preview" aria-hidden="true"><i /><b /><em /></span><span>{label}</span>
        </button>)}
      </div>
    </article>
    {others.length > 0 && <article className="setting-select-row nyap-copy"><div><strong>{tr("appearance.copyAnotherAccountsTheme")}</strong><small>{tr("appearance.takesTheirThemeAccentDensity")}</small></div>
      <MenuSelect className="setting-select" value="" onChange={copyFrom} label={tr("appearance.copyAnotherAccountsTheme")} options={[{ value: "", label: tr("appearance.chooseAccount") }, ...others.map((item) => ({ value: item.id, label: `${item.name} · ${themes.find((theme) => theme.id === item.theme)?.label || item.theme}` }))]} />
    </article>}
    <article><div><strong>{tr("appearance.matchDevice")}</strong><small>{look.mode === "system" ? tr("appearance.lightWhenDeviceLightOtherwise") : tr("appearance.chosenThemeStaysWhateverDevice")}</small></div>
      <button type="button" role="switch" aria-checked={look.mode === "system"} aria-label={tr("appearance.matchDevice")} className={`ny-switch${look.mode === "system" ? " on" : ""}`} onClick={() => update({ mode: look.mode === "system" ? "theme" : "system" })}><span aria-hidden="true" /></button>
    </article>
    <article><div><strong>{tr("appearance.accentColour")}</strong><small>{tr("appearance.buttonsSelectionHighlightsAdjustedAutomatically")}</small></div>
      <div className="nyap nyap-swatches" role="radiogroup" aria-label={tr("appearance.accentColour")}>
        <button type="button" role="radio" aria-checked={!look.accent} className="nyap-swatch theme" title={tr("appearance.themeColour")} aria-label={tr("appearance.themeColour")} onClick={() => update({ accent: null })} />
        {ACCENTS.map((color) => <button type="button" key={color} role="radio" aria-checked={look.accent === color} className="nyap-swatch" style={{ "--nyap-swatch": color }} title={color} aria-label={tr("appearance.accent", color)} onClick={() => update({ accent: color })} />)}
        <label className={`nyap-custom${custom ? " active" : ""}`} style={custom ? { background: look.accent } : undefined} title={tr("appearance.customColour")}>
          <input type="color" value={look.accent || "#b8ff5e"} aria-label={tr("appearance.customColour")} onChange={(event) => update({ accent: event.target.value })} />
          {!custom && <span aria-hidden="true">+</span>}
        </label>
      </div>
    </article>
    <article><div><strong>{tr("appearance.density")}</strong><small>{tr("appearance.spacingListsCardsMenus")}</small></div>
      <div className="nyap nyap-segment" role="radiogroup" aria-label={tr("appearance.density")}>
        {densities.map(([value, label]) => <button type="button" key={value} role="radio" aria-checked={look.density === value} onClick={() => look.density !== value && update({ density: value })}>{label}</button>)}
      </div>
    </article>
    <article><div><strong>{tr("appearance.threadWidth")}</strong><small>{tr("appearance.readingColumnConversationsLargeScreens")}</small></div>
      <div className="nyap nyap-segment" role="radiogroup" aria-label={tr("appearance.threadWidth")}>
        {widths.map(([value, label]) => <button type="button" key={value} role="radio" aria-checked={look.threadWidth === value} onClick={() => look.threadWidth !== value && update({ threadWidth: value })}>{label}</button>)}
      </div>
    </article>
    <article><div><strong>{tr("appearance.conversationText")}</strong><small>{tr("appearance.sizeMessagesRepliesRestInterface")}</small></div>
      <div className="nyap nyap-segment" role="radiogroup" aria-label={tr("appearance.conversationText")}>
        {texts.map(([value, label]) => <button type="button" key={value} role="radio" aria-checked={look.threadText === value} onClick={() => look.threadText !== value && update({ threadText: value })}>{label}</button>)}
      </div>
    </article>
    <article className="setting-select-row nyap-persona"><div><strong>{tr("appearance.workspaceProfile")}</strong><small>{tr("appearance.workspaceProfileHint")}</small></div>
      <MenuSelect className="setting-select" value={look.persona} onChange={(persona) => update({ persona })} label={tr("appearance.workspaceProfile")} options={personas.map(([value, label]) => ({ value, label }))} />
    </article>
    <article className="setting-select-row"><div><strong>{tr("appearance.font")}</strong><small>{tr("appearance.interfaceTextCodeTerminalsStay")}</small></div>
      <MenuSelect className="setting-select" value={look.font} onChange={(font) => update({ font })} label={tr("appearance.font")} options={[{ value: "default", label: tr("appearance.interDefault") }, { value: "system", label: tr("appearance.systemFont") }, { value: "serif", label: tr("appearance.serif") }, { value: "mono", label: tr("appearance.monospace") }]} />
    </article>
    <article className="nyap-preview-row"><div><strong>{tr("common.preview")}</strong><small>{tr("appearance.livePreviewChoices")}</small></div>
      <div className="nyap-preview" aria-hidden="true">
        <nav><span className="on"><i />{tr("appearance.atlas")}</span><span><i />{tr("appearance.orbit")}</span><span><i />{tr("common.notes")}</span></nav>
        <div>
          <p>{tr("appearance.agentDone3FilesChanged")} <code>npm test</code> {tr("appearance.passing")}</p>
          <footer><b>{tr("common.send")}</b><em>{tr("common.ready")}</em></footer>
        </div>
      </div>
    </article>
    {(dirty || error) && <div className="nyap-draft" role="status">
      <span><strong>{source ? tr("appearance.previewingSTheme", source) : tr("common.preview")}</strong><small className={error ? "error-text" : undefined}>{error || tr("appearance.notSavedYetCancelRestores")}</small></span>
      <button type="button" className="ghost" onClick={cancel} disabled={saving}>{tr("common.cancel")}</button>
      <button type="button" className="primary" onClick={apply} disabled={saving || !dirty}>{saving ? tr("common.saving") : tr("common.apply")}</button>
    </div>}
  </>;
}
