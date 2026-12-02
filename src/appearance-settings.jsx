// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import "./appearance.css";
import { ACCENTS, applyAppearance, currentAppearance, normalizeAppearance } from "./appearance.js";
import { tr } from "./i18n.js";
import { MenuSelect } from "./shell/menu-select.jsx";

// Thème et apparence du profil. Chaque choix s'affiche tout de suite en aperçu sur toute l'interface ; rien n'est enregistré avant « Appliquer ».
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
  // Quitter les réglages sans appliquer rend l'apparence enregistrée.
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
    if (other) preview(lookOf(other), other.name);
  };
  const custom = look.accent && !ACCENTS.includes(look.accent);
  const densities = [["compact", tr("Compacte")], ["comfortable", tr("Confort")], ["spacious", tr("Aérée")]];
  const widths = [["comfort", tr("Standard")], ["wide", tr("Large")], ["full", tr("Pleine largeur")]];
  const texts = [["small", tr("Petit")], ["default", tr("Normal")], ["large", tr("Grand")]];

  return <>
    <article className="ny-theme-picker module-settings" aria-label={tr("Thème")}><div><strong>{tr("Thème")}</strong><small>{tr("Sombre, clair ou Château ; chaque profil garde le sien.")}</small></div>
      <div className="ny-theme-options" role="radiogroup" aria-label={tr("Thème")}>
        {themes.map(({ id, label }) => <button type="button" key={id} role="radio" aria-checked={draft.theme === id} className={`ny-theme-option${draft.theme === id ? " active" : ""}`} data-preview={id} onClick={() => draft.theme !== id && preview({ ...draft, theme: id }, source)}>
          <span className="ny-theme-preview" aria-hidden="true"><i /><b /><em /></span><span>{label}</span>
        </button>)}
      </div>
    </article>
    {others.length > 0 && <article className="setting-select-row nyap-copy"><div><strong>{tr("Copier le thème d'un compte")}</strong><small>{tr("Reprend son thème, son accent, sa densité et sa police, en aperçu avant d'appliquer.")}</small></div>
      <MenuSelect className="setting-select" value="" onChange={copyFrom} label={tr("Copier le thème d'un compte")} options={[{ value: "", label: tr("Choisir un compte") }, ...others.map((item) => ({ value: item.id, label: `${item.name} · ${themes.find((theme) => theme.id === item.theme)?.label || item.theme}` }))]} />
    </article>}
    <article><div><strong>{tr("Suivre l'appareil")}</strong><small>{look.mode === "system" ? tr("Clair quand l'appareil est clair ; sinon le thème sombre choisi ci-dessus.") : tr("Le thème choisi reste affiché, quel que soit le réglage de l'appareil.")}</small></div>
      <button type="button" role="switch" aria-checked={look.mode === "system"} aria-label={tr("Suivre l'appareil")} className={`ny-switch${look.mode === "system" ? " on" : ""}`} onClick={() => update({ mode: look.mode === "system" ? "theme" : "system" })}><span aria-hidden="true" /></button>
    </article>
    <article><div><strong>{tr("Couleur d'accent")}</strong><small>{tr("Boutons, sélection et repères. Ajustée automatiquement pour rester lisible en thème clair.")}</small></div>
      <div className="nyap nyap-swatches" role="radiogroup" aria-label={tr("Couleur d'accent")}>
        <button type="button" role="radio" aria-checked={!look.accent} className="nyap-swatch theme" title={tr("Couleur du thème")} aria-label={tr("Couleur du thème")} onClick={() => update({ accent: null })} />
        {ACCENTS.map((color) => <button type="button" key={color} role="radio" aria-checked={look.accent === color} className="nyap-swatch" style={{ "--nyap-swatch": color }} title={color} aria-label={tr("Accent {0}", color)} onClick={() => update({ accent: color })} />)}
        <label className={`nyap-custom${custom ? " active" : ""}`} style={custom ? { background: look.accent } : undefined} title={tr("Couleur personnalisée")}>
          <input type="color" value={look.accent || "#b8ff5e"} aria-label={tr("Couleur personnalisée")} onChange={(event) => update({ accent: event.target.value })} />
          {!custom && <span aria-hidden="true">+</span>}
        </label>
      </div>
    </article>
    <article><div><strong>{tr("Densité")}</strong><small>{tr("Espacement des listes, des cartes et des menus.")}</small></div>
      <div className="nyap nyap-segment" role="radiogroup" aria-label={tr("Densité")}>
        {densities.map(([value, label]) => <button type="button" key={value} role="radio" aria-checked={look.density === value} onClick={() => look.density !== value && update({ density: value })}>{label}</button>)}
      </div>
    </article>
    <article><div><strong>{tr("Largeur du fil")}</strong><small>{tr("Colonne de lecture des conversations sur grand écran ; sans effet sur téléphone.")}</small></div>
      <div className="nyap nyap-segment" role="radiogroup" aria-label={tr("Largeur du fil")}>
        {widths.map(([value, label]) => <button type="button" key={value} role="radio" aria-checked={look.threadWidth === value} onClick={() => look.threadWidth !== value && update({ threadWidth: value })}>{label}</button>)}
      </div>
    </article>
    <article><div><strong>{tr("Texte des conversations")}</strong><small>{tr("Taille des messages et des réponses ; le reste de l'interface ne change pas.")}</small></div>
      <div className="nyap nyap-segment" role="radiogroup" aria-label={tr("Texte des conversations")}>
        {texts.map(([value, label]) => <button type="button" key={value} role="radio" aria-checked={look.threadText === value} onClick={() => look.threadText !== value && update({ threadText: value })}>{label}</button>)}
      </div>
    </article>
    <article className="setting-select-row"><div><strong>{tr("Police")}</strong><small>{tr("Texte de l'interface ; le code et les terminaux restent en chasse fixe.")}</small></div>
      <MenuSelect className="setting-select" value={look.font} onChange={(font) => update({ font })} label={tr("Police")} options={[{ value: "default", label: tr("Inter (par défaut)") }, { value: "system", label: tr("Police du système") }, { value: "serif", label: tr("Avec empattements") }, { value: "mono", label: tr("Chasse fixe") }]} />
    </article>
    <article className="nyap-preview-row"><div><strong>{tr("Aperçu")}</strong><small>{tr("Rendu en direct de tes choix.")}</small></div>
      <div className="nyap-preview" aria-hidden="true">
        <nav><span className="on"><i />{tr("Atlas")}</span><span><i />{tr("Orbit")}</span><span><i />{tr("Notes")}</span></nav>
        <div>
          <p>{tr("L'agent a terminé : 3 fichiers modifiés,")} <code>npm test</code> {tr("au vert.")}</p>
          <footer><b>{tr("Envoyer")}</b><em>{tr("Prêt")}</em></footer>
        </div>
      </div>
    </article>
    {(dirty || error) && <div className="nyap-draft" role="status">
      <span><strong>{source ? tr("Aperçu du thème de {0}", source) : tr("Aperçu")}</strong><small className={error ? "error-text" : undefined}>{error || tr("Pas encore enregistré ; Annuler revient à ton apparence.")}</small></span>
      <button type="button" className="ghost" onClick={cancel} disabled={saving}>{tr("Annuler")}</button>
      <button type="button" className="primary" onClick={apply} disabled={saving || !dirty}>{saving ? tr("Enregistrement…") : tr("Appliquer")}</button>
    </div>}
  </>;
}
