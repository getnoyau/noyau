// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect } from "react";
import { useSortable } from "./ui/use-sortable.js";
import { tr } from "./i18n.js";
import { hasModuleTab, OPTIONAL_TABS, reorderVisible, tabModuleId, toggleModuleTab } from "../shared/project-layout.js";
import { AppIcon } from "./app-icon.jsx";

export function ModuleTabToggle({ layout, moduleId, onChange }) {
  const on = hasModuleTab(layout, moduleId);
  return (
    <button type="button" className={`module-pin ${on ? "pinned" : ""}`} aria-pressed={on} title={tr("Afficher ce module comme un onglet du projet")} onClick={() => onChange(toggleModuleTab(layout, moduleId, !on))}>
      {on ? tr("✓ Affiché en onglet") : tr("＋ Afficher en onglet")}
    </button>
  );
}

export function ProjectLayoutEditor({ layout, labels, modules, shown = () => true, onToggleSection, onChange, onClose, onReset }) {
  const byId = new Map(modules.map((module) => [module.id, module]));
  const order = layout.order.filter((tab) => tabModuleId(tab) ? byId.has(tabModuleId(tab)) : Boolean(labels[tab]));
  const available = modules.filter((module) => !hasModuleTab(layout, module.id));
  const label = (tab) => labels[tab] || byId.get(tabModuleId(tab))?.name || tab;
  const sort = useSortable({
    order, label, grip: ".pw-layout-grip", actions: "button, select",
    onCommit: (preview) => onChange({ ...layout, order: reorderVisible(layout.order, preview) }),
  });
  const { drag, dragRef, announce, listRef, visible } = sort;

  useEffect(() => {
    const key = (event) => { if (event.key === "Escape" && !dragRef.current && !event.defaultPrevented) onClose(); };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);

  const row = (tab, ghost = false) => (
    <div className="pw-layout-row">
      <button type="button" className="pw-layout-grip" {...sort.gripProps(tab, ghost)}
        aria-label={tr("Déplacer {0}", label(tab))} aria-describedby={ghost ? undefined : "pw-layout-help"}
        title={tr("Glisser pour déplacer")}
        onBlur={() => { if (dragRef.current?.via === "keyboard" && dragRef.current.key === tab && document.activeElement?.closest?.(".pw-layout-editor") !== listRef.current?.closest(".pw-layout-editor")) sort.drop(); }}>
        <AppIcon name="grip" size={16}/>
      </button>
      <strong>{label(tab)}{tabModuleId(tab) && <small>{tr("module")}</small>}</strong>
      {OPTIONAL_TABS.includes(tab) && onToggleSection && <button type="button" className="ghost pw-layout-eye" tabIndex={ghost ? -1 : 0} aria-pressed={shown(tab)} onClick={() => onToggleSection(tab, !shown(tab))} aria-label={shown(tab) ? tr("Masquer {0}", label(tab)) : tr("Afficher {0}", label(tab))} title={shown(tab) ? tr("Masquer {0}", label(tab)) : tr("Afficher {0}", label(tab))}><AppIcon name={shown(tab) ? "eye" : "eyeOff"} size={15}/></button>}
      {tabModuleId(tab) && <button type="button" className="ghost" tabIndex={ghost ? -1 : 0} onClick={() => onChange(toggleModuleTab(layout, tabModuleId(tab), false))} aria-label={tr("Retirer {0}", label(tab))}>×</button>}
    </div>
  );
  const rowClass = (tab) => `${tabModuleId(tab) ? "is-module" : ""}${OPTIONAL_TABS.includes(tab) && !shown(tab) ? " is-off" : ""}`;

  return (
    <section className={`pw-layout-editor${drag ? " is-sorting" : ""}`} aria-label={tr("Organiser les onglets")}>
      <header>
        <h3>{tr("Organiser les onglets")}</h3>
        <span>
          <button type="button" className="ghost" onClick={onReset}>{tr("Par défaut")}</button>
          <button type="button" className="pw-layout-done" onClick={onClose}>{tr("Terminé")}</button>
        </span>
      </header>
      <p id="pw-layout-help">{tr("Fais glisser la poignée pour changer l'ordre (au doigt : appui long sur la ligne puis glisser ; au clavier : Espace puis flèches). Ajoute des modules comme onglets à part : ils restent aussi dans Modules.")}</p>
      <p>{tr("Planification, Budget et Modules n'apparaissent que si le projet s'en sert : affiche-les ici pour les configurer, ou masque-les.")}</p>
      <ol ref={listRef}>
        {visible.map((tab) => (
          <li key={tab} data-tab={tab} {...sort.rowProps(tab)} className={`${rowClass(tab)}${sort.rowState(tab)}`}>
            {row(tab)}
          </li>
        ))}
      </ol>
      {sort.ghostStyle && <div className={`pw-layout-ghost ${rowClass(drag.key)}`} aria-hidden="true" style={sort.ghostStyle}>{row(drag.key, true)}</div>}
      <div className="pw-layout-live" aria-live="assertive" role="status">{announce}</div>
      {available.length > 0 && <select className="pw-layout-add" value="" onChange={(event) => event.target.value && onChange(toggleModuleTab(layout, event.target.value, true))} aria-label={tr("Ajouter un module en onglet")}>
        <option value="">{tr("＋ Ajouter un module en onglet")}</option>
        {available.map((module) => <option key={module.id} value={module.id}>{module.name}</option>)}
      </select>}
    </section>
  );
}
