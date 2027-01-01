// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr } from "../i18n.js";
import { ScreenPillSlot } from "../screen-control/pill-slot.jsx";
import { groupSections } from "./settings-groups.js";
import { useBackLayer } from "./use-back-layer.js";

const Chevron = ({ dir }) => <svg className="ny-m-chevron" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={dir === "left" ? "m15 5-7 7 7 7" : "m9 5 7 7-7 7"}/></svg>;

// Settings on phone: full-screen section list, then one sub-page per section.
// sections: [{ id, title, description, icon, group, onOpen }]; a section with onOpen is a link: onLink(id) opens it instead of a sub-page; renderSection(id) renders the section's real content (no duplicate).
// direct: the section was opened from outside the settings (an Espace tile); back then leaves the settings too.
// compact (mockup 07): title and trailing value only; top and footer frame the list (profile and Connect cards, "Powered by Noyau").
export function PhoneSettings({ sections = [], renderSection, initialId = "", backLabel = "", navLabel = "", direct = false, compact = false, top = null, footer = null, onLink = null }) {
  const [openId, setOpenId] = useState(() => (sections.some((section) => section.id === initialId && !section.onOpen) ? initialId : ""));
  const root = useRef(null);
  const leave = useRef(direct && Boolean(openId));
  const close = () => {
    if (leave.current) { leave.current = false; window.dispatchEvent(new CustomEvent("noyau:view-back")); return; }
    setOpenId("");
  };
  useBackLayer(Boolean(openId), close);
  useEffect(() => { root.current?.closest(".content, .page")?.scrollTo?.({ top: 0 }); window.scrollTo?.(0, 0); }, [openId]);
  const current = sections.find((section) => section.id === openId);
  if (current) {
    return <div className="ny-m-settings ny-m-settings-page" ref={root} data-section={current.id}>
      <header className="ny-m-settings-head">
        <button type="button" className="ny-m-settings-back" aria-label={backLabel || tr("common.backSettings")} onClick={close}><Chevron dir="left"/></button>
        <h2>{current.title}</h2>
        <ScreenPillSlot />
      </header>
      {current.description && <p className="ny-m-settings-intro">{current.description}</p>}
      <div className="ny-m-settings-body">{renderSection?.(current.id)}</div>
    </div>;
  }
  return <nav className={`ny-m-settings ny-m-settings-list${compact ? " compact" : ""}`} ref={root} aria-label={navLabel || tr("common.settingsSections")}>
    {top}
    {groupSections(sections.filter((section) => !section.phoneUnlisted)).map((group) => <section key={group.name || "_"} className="ny-m-settings-group">
      {group.name && <h3>{group.name}</h3>}
      <div className="ny-m-settings-rows">
        {group.sections.map((section) => <button type="button" key={section.id} className="ny-m-settings-row" data-section={section.id} onClick={() => (section.onOpen ? onLink?.(section.id) : setOpenId(section.id))}>
          {section.icon && <span className="ny-m-settings-icon" aria-hidden="true">{section.icon}</span>}
          <span className="ny-m-settings-text"><strong>{section.title}{section.badge && <i className={`ny-update-pin inline${section.isAlert ? " alert" : ""}`} role="img" aria-label={section.badge} />}</strong>{!compact && section.description && <small>{section.description}</small>}</span>
          {section.value && <span className="ny-m-settings-value">{section.value}</span>}
          <Chevron dir="right"/>
        </button>)}
      </div>
    </section>)}
    {footer}
  </nav>;
}

export default PhoneSettings;
