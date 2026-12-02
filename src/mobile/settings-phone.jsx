// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr } from "../i18n.js";
import { groupSections } from "./settings-groups.js";
import { useBackLayer } from "./use-back-layer.js";

const Chevron = ({ dir }) => <svg className="ny-m-chevron" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={dir === "left" ? "m15 5-7 7 7 7" : "m9 5 7 7-7 7"}/></svg>;

// Réglages sur téléphone : liste plein écran des sections, puis une sous-page par section.
// sections : [{ id, title, description, icon, group }] ; renderSection(id) rend le contenu réel de la section (aucun doublon).
export function PhoneSettings({ sections = [], renderSection, initialId = "", backLabel = "", navLabel = "" }) {
  const [openId, setOpenId] = useState(() => (sections.some((section) => section.id === initialId) ? initialId : ""));
  const root = useRef(null);
  const close = () => setOpenId("");
  useBackLayer(Boolean(openId), close);
  useEffect(() => { root.current?.closest(".content, .page")?.scrollTo?.({ top: 0 }); window.scrollTo?.(0, 0); }, [openId]);
  const current = sections.find((section) => section.id === openId);
  if (current) {
    return <div className="ny-m-settings ny-m-settings-page" ref={root} data-section={current.id}>
      <header className="ny-m-settings-head">
        <button type="button" className="ny-m-settings-back" aria-label={backLabel || tr("Retour aux réglages")} onClick={close}><Chevron dir="left"/></button>
        <h2>{current.title}</h2>
      </header>
      {current.description && <p className="ny-m-settings-intro">{current.description}</p>}
      <div className="ny-m-settings-body">{renderSection?.(current.id)}</div>
    </div>;
  }
  return <nav className="ny-m-settings ny-m-settings-list" ref={root} aria-label={navLabel || tr("Sections des réglages")}>
    {groupSections(sections).map((group) => <section key={group.name || "_"} className="ny-m-settings-group">
      {group.name && <h3>{group.name}</h3>}
      <div className="ny-m-settings-rows">
        {group.sections.map((section) => <button type="button" key={section.id} className="ny-m-settings-row" data-section={section.id} onClick={() => setOpenId(section.id)}>
          {section.icon && <span className="ny-m-settings-icon" aria-hidden="true">{section.icon}</span>}
          <span className="ny-m-settings-text"><strong>{section.title}{section.badge && <i className="ny-update-pin inline" role="img" aria-label={section.badge} />}</strong>{section.description && <small>{section.description}</small>}</span>
          <Chevron dir="right"/>
        </button>)}
      </div>
    </section>)}
  </nav>;
}

export default PhoneSettings;
