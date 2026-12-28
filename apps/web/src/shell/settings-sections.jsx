// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useRef, useState } from "react";
import { tr, trKey } from "../i18n.js";
import { PhoneSettings } from "../mobile/settings-phone.jsx";
import { NyMark } from "../mobile/space-screen.jsx";
import { SectionSlotContext } from "./section-actions.jsx";
import { ScrollArrows, useScrollEdges } from "../ui/scroll-edges.jsx";

// Settings: grouped navigation + search on the left, one section at a time on the right (>= 760 px).
// Phone (< 760 px): PhoneSettings (apps/web/src/mobile) shows the section list then a sub-page, with native back.

export const SETTINGS_SAVED_EVENT = "noyau:settings-saved";
export const SETTINGS_OPEN_EVENT = "noyau:settings-section";
// Subtle "Saved" feedback: api() emits it after each successful write, local preferences call it themselves.
export const ADMIN_OPEN_EVENT = "noyau:admin-section";
const OPEN_EVENTS = { settings: SETTINGS_OPEN_EVENT, admin: ADMIN_OPEN_EVENT };
// Section requested before the page is mounted (Ctrl+K palette): read on mount. One per page (Settings, Administration).
const requested = { settings: "", admin: "" };
export function openSettingsSection(id, scope = "settings") {
  requested[scope] = id;
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(OPEN_EVENTS[scope], { detail: id }));
}
export const openAdminSection = (id) => openSettingsSection(id, "admin");
// Sections offered by the Ctrl+K palette; the order follows the Settings navigation.
export const SETTINGS_SECTION_LINKS = [
  ["compte", trKey("common.myAccount")], ["general", trKey("settings.general")], ["aide", trKey("common.helpGettingStarted")], ["import", trKey("systems.sectionTitle")], ["accueil", trKey("common.home")], ["apparence", trKey("settings.appearance")], ["notifications", trKey("common.notifications")],
  ["moteurs", trKey("settings.accountsEngines")], ["agents", trKey("settings.agentBehaviour")], ["fils", trKey("common.threads")], ["workers", trKey("common.aiWorkers")], ["automations", trKey("common.automations")],
  ["api", trKey("common.apiMcpAccess")], ["chrome", trKey("settings.chromeExtension")], ["connections", trKey("settings.connections")], ["telegram", trKey("settings.telegram")], ["passerelle", trKey("common.modelGateway")], ["runners", trKey("common.runners")], ["depots", trKey("common.gitRepositories")], ["appareil", trKey("settings.device")], ["machine", trKey("common.machine")], ["stockage", trKey("common.storage")],
];
// Administration sections offered by the palette (admins only).
export const ADMIN_SECTION_LINKS = [
  ["apercu", trKey("admin.overview")], ["comptes", trKey("admin.accounts")], ["moteurs", trKey("admin.engines")], ["ollama", trKey("admin.ollama")], ["passerelle", trKey("common.modelGateway")],
  ["modules", trKey("admin.pluginsModules")], ["connect", trKey("api.noyauConnect")], ["google", trKey("tool.chip.google")], ["exterieur", trKey("admin.remoteAccess")], ["securite", trKey("common.security")], ["journal", trKey("common.log")], ["stockage", trKey("admin.storageBackups")],
];
export function announceSettingsSaved() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SETTINGS_SAVED_EVENT));
}

const ICON_PATHS = {
  general: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
  accueil: "M4 11 12 4l8 7M6 9.5V20h12V9.5M10 20v-5h4v5",
  runners: "M3 5h8v6H3zM13 13h8v6h-8zM7 11v4h6M17 13V9h-6",
  apparence: "M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.9 1.2-1.8-.5-1-.2-2.2 1-2.2H17a4 4 0 0 0 4-4c0-5.5-4-10-9-10ZM7.5 11.5h.01M10 7.5h.01M15 7.5h.01",
  notifications: "M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16ZM10 20.5a2 2 0 0 0 4 0",
  moteurs: "M12 3 4 7.5v9L12 21l8-4.5v-9L12 3ZM4 7.5l8 4.5 8-4.5M12 12v9",
  agents: "M12 4v2M8 9h8a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-4a3 3 0 0 1 3-3ZM9.5 13.5h.01M14.5 13.5h.01",
  fils: "M5 6h14M5 12h14M5 18h9",
  automations: "M13 3 5 14h6l-1 7 8-11h-6l1-7Z",
  skills: "M9 7 4 12l5 5M15 7l5 5-5 5",
  workers: "M4 5h16v10H4zM9 19h6M12 15v4",
  profils: "M16 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM21 20v-1a4 4 0 0 0-3-3.9M15.5 4.1a3.5 3.5 0 0 1 0 6.8",
  connections: "M9 7V3M15 7V3M7 7h10v4a5 5 0 0 1-10 0V7ZM12 16v5",
  google: "M20 12.2c0-.6-.1-1.2-.2-1.8H12v3.4h4.5a3.9 3.9 0 0 1-1.7 2.5M12 20a8 8 0 1 1 5.3-14",
  api: "M15 7a4 4 0 1 1-3.9 4.9L4 19v2h3v-2h2v-2h2l1.1-1.1A4 4 0 0 1 15 7ZM16 10h.01",
  depots: "M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 9a9 9 0 0 1-9 9",
  chrome: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM12 8.5h8.2M9 13.8 4.9 6.6M15 13.8l-4.1 7.1",
  passerelle: "M4 12h4M16 12h4M8 8h8v8H8zM12 4v4M12 16v4",
  telegram: "M21 4 3 11l6 2 2 6 3-4 5 4 2-15ZM9 13l8-6",
  administration: "M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3ZM9 12l2 2 4-4",
  appareil: "M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM11 18h2",
  machine: "M5 4h14v6H5zM5 14h14v6H5zM8 7h.01M8 17h.01",
  connect: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM7 7l2.5 2.5M17 17l-2.5-2.5",
  exterieur: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  serveur: "M4 12h16M12 4a12 12 0 0 1 0 16M12 4a12 12 0 0 0 0 16M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z",
  import: "M12 3v12M7 10l5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4",
  aide: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.6M12 17h.01",
  modules: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  usage: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  compte: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM5 20a7 7 0 0 1 14 0",
  apercu: "M4 13h6V4H4zM14 20h6v-9h-6zM14 8h6V4h-6zM4 20h6v-3H4z",
  comptes: "M16 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM21 20v-1a4 4 0 0 0-3-3.9M15.5 4.1a3.5 3.5 0 0 1 0 6.8",
  ollama: "M8 4c-1 0-2 1-2 3v3c-1 1-2 2-2 4 0 3 2 6 8 6s8-3 8-6c0-2-1-3-2-4V7c0-2-1-3-2-3s-2 1-2 3v1h-4V7c0-2-1-3-2-3ZM10 14h.01M14 14h.01",
  securite: "M6 11V8a6 6 0 1 1 12 0v3M5 11h14v10H5zM12 15v2",
  journal: "M6 3h10l3 3v15H6zM9 9h7M9 13h7M9 17h4",
  stockage: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3ZM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
};

export function SettingsIcon({ id }) {
  if (id === "apropos") return <NyMark className="ny-settings-icon" />;
  return (
    <svg className="ny-settings-icon" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={ICON_PATHS[id] || ICON_PATHS.general} />
    </svg>
  );
}

// A section: title, help sentence and its actions in the header, then rows in a single panel.
// plain: the child draws its own single-level cards (rich lists: machines, keys, servers) under the same header.
// bare (Administration only, until it moves to plain): the child draws its own header and panel.
// onOpen: the section is a link to another page (no content of its own): its entry opens that page.
export function SettingsSection({ id, title, description, plain = false, bare = false, hidden = false, onOpen = null, children }) {
  const [slot, setSlot] = useState(null);
  if (onOpen) return null;
  const free = plain || bare;
  return (
    <section className={`ny-settings-section${plain ? " plain" : ""}${bare ? " bare" : ""}`} id={`reglages-${id}`} hidden={hidden} aria-labelledby={`reglages-${id}-titre`}>
      <header className="ny-settings-section-head">
        <div className="ny-settings-section-title">
          <h2 id={`reglages-${id}-titre`}>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        <div className="ny-settings-section-actions" ref={setSlot} />
      </header>
      <SectionSlotContext.Provider value={slot}>
        {free ? children : <div className="panel settings-list">{children}</div>}
      </SectionSlotContext.Provider>
    </section>
  );
}

const fold = (text) => String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Search index read from the DOM: it also covers sub-component settings, with no list to keep up to date.
const ROWS = ".settings-list > article, .panel > header:first-child, .panel-head, .nyp-card-head, .ny-theme-picker";
function searchIndex(root, sections) {
  const items = [];
  for (const { id, title, description } of sections) {
    const node = root?.querySelector(`#reglages-${id}`);
    items.push({ key: `${id}:`, section: id, sectionTitle: title, label: title, hint: description || "", text: fold(`${title} ${description || ""}`), index: -1 });
    if (!node) continue;
    const rows = node.querySelectorAll(ROWS);
    rows.forEach((row, index) => {
      const label = row.querySelector("strong, h3, legend")?.textContent?.trim() || row.getAttribute("aria-label") || "";
      if (!label) return;
      const hint = row.querySelector("small, p")?.textContent?.trim() || "";
      items.push({ key: `${id}:${index}`, section: id, sectionTitle: title, label, hint, text: fold(`${label} ${hint} ${row.textContent}`), index });
    });
  }
  return items;
}

function readSection(ids, scope) {
  if (requested[scope] && ids.includes(requested[scope])) return requested[scope];
  try {
    const value = new URLSearchParams(location.search).get("section");
    return ids.includes(value) ? value : null;
  } catch { return null; }
}

function writeSection(id) {
  try {
    const url = new URL(location.href);
    if (id) url.searchParams.set("section", id); else url.searchParams.delete("section");
    history.replaceState(history.state, "", url);
  } catch { /* adresse optionnelle */ }
}

export function usePhone() {
  const query = "(max-width: 759px)";
  const [phone, setPhone] = useState(() => typeof matchMedia === "function" && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return undefined;
    const list = matchMedia(query);
    const update = () => setPhone(list.matches);
    list.addEventListener?.("change", update);
    return () => list.removeEventListener?.("change", update);
  }, []);
  return phone;
}

// Administration ("admin" scope) reuses the same page: title, labels and deep-link event change.
// phoneUnlisted: the phone list leaves the section out because phoneTop already leads to it (no two look-alike entries).
// Phone extras (mockup 07): phoneHeader { onClose, info } adds close and info buttons, phoneTop(open) and phoneFooter frame the list, compactPhone drops row descriptions.
// defaultSection: where the page lands with no section asked (Settings opens on General even though My account is listed first).
export function SettingsLayout({ children, scope = "settings", title = "", className = "", labels = {}, phoneHeader = null, phoneTop = null, phoneFooter = null, compactPhone = false, defaultSection = "" }) {
  const text = {
    search: tr("shell.searchSettings2"), searchLabel: tr("shell.searchSettings"), nav: tr("common.settingsSections"),
    empty: tr("shell.noSettingMatches"), back: tr("common.backSettings"), ...labels,
  };
  const phone = usePhone();
  const sections = React.Children.toArray(children).filter((child) => child?.type === SettingsSection && (phone || !child.props.phoneOnly));
  const meta = sections.map(({ props }) => ({ id: props.id, title: props.title, description: props.description, group: props.group || "", badge: props.badge || "", isAlert: Boolean(props.isAlert), value: props.value || "", onOpen: props.onOpen || null, phoneUnlisted: Boolean(props.phoneUnlisted) }));
  const links = new Map(meta.filter((item) => item.onOpen).map((item) => [item.id, item.onOpen]));
  const ids = meta.filter((item) => !item.onOpen).map((item) => item.id);
  const [initialSection] = useState(() => readSection(ids, scope));
  // Asked by another screen (openSettingsSection) rather than restored from the address.
  const [directOpen] = useState(() => Boolean(requested[scope]) && requested[scope] === initialSection);
  useEffect(() => { requested[scope] = ""; if (initialSection) writeSection(initialSection); }, []);
  const [active, setActive] = useState(() => initialSection || (ids.includes(defaultSection) ? defaultSection : ids[0]));
  // Phone: a search or link reopens PhoneSettings directly on the wanted section.
  const [phoneTarget, setPhoneTarget] = useState(() => ({ id: initialSection || "", n: 0 }));
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [saved, setSaved] = useState(false);
  const [indexVersion, setIndexVersion] = useState(0);
  const root = useRef(null);
  const [tocRef, tocEdges, toc] = useScrollEdges();
  const searchInput = useRef(null);
  const pending = useRef(null);
  const indexRoot = useRef(null);
  const searching = Boolean(query.trim());
  // Phone: sections are only mounted during search, in a hidden index; read again once their data has loaded.
  useEffect(() => {
    if (!phone || !searching) return undefined;
    const timers = [150, 600, 1500].map((delay) => setTimeout(() => setIndexVersion((value) => value + 1), delay));
    return () => timers.forEach(clearTimeout);
  }, [phone, searching]);

  // Strip navigation (tablet): the active section is always in view, clear of the faded ends.
  useEffect(() => {
    const button = toc?.querySelector("button.active");
    if (!button || toc.scrollWidth <= toc.clientWidth) return;
    const box = button.getBoundingClientRect(), strip = toc.getBoundingClientRect(), margin = 48;
    if (box.left < strip.left + margin) toc.scrollLeft -= strip.left + margin - box.left;
    else if (box.right > strip.right - margin) toc.scrollLeft += box.right - (strip.right - margin);
  }, [toc, active]);

  // Only writes that follow a gesture in Settings trigger "Saved" (not background requests).
  const touched = useRef(0);
  useEffect(() => {
    let timer;
    const node = root.current;
    const mark = (event) => { if (event.target?.closest?.(".ny-settings-body, .ny-m-settings-body")) touched.current = Date.now(); };
    node?.addEventListener("pointerdown", mark, true);
    node?.addEventListener("keydown", mark, true);
    const show = () => {
      if (Date.now() - touched.current > 10000) return;
      setSaved(true); clearTimeout(timer); timer = setTimeout(() => setSaved(false), 1800); };
    window.addEventListener(SETTINGS_SAVED_EVENT, show);
    return () => { window.removeEventListener(SETTINGS_SAVED_EVENT, show); node?.removeEventListener("pointerdown", mark, true); node?.removeEventListener("keydown", mark, true); clearTimeout(timer); };
  }, []);

  const open = (id, index = -1) => {
    if (id === requested[scope]) requested[scope] = "";
    if (links.has(id)) { links.get(id)(); return; }
    if (!ids.includes(id)) return;
    setActive(id);
    setSaved(false);
    pending.current = index >= 0 ? { id, index } : null;
    if (phone) { setPhoneTarget((target) => ({ id, n: target.n + 1 })); return; }
    writeSection(id);
    if (index < 0) requestAnimationFrame(() => {
      const node = document.getElementById(`reglages-${id}`);
      if (!node) return;
      const top = node.getBoundingClientRect().top;
      if (top < 0 || top > innerHeight * 0.5) node.scrollIntoView({ block: "start" });
    });
  };

  // Ctrl+K palette and internal links: window.dispatchEvent(new CustomEvent("noyau:settings-section", { detail: "machine" })).
  useEffect(() => {
    const onOpen = (event) => open(event.detail);
    window.addEventListener(OPEN_EVENTS[scope], onOpen);
    return () => window.removeEventListener(OPEN_EVENTS[scope], onOpen);
  });

  // Row found by search: show it and highlight it briefly.
  // On phone the sub-page loads its data afterwards: retry for a short moment.
  useEffect(() => {
    const target = pending.current;
    if (!target) return undefined;
    let tries = 0, timer;
    const find = () => {
      const row = document.querySelectorAll(`.ny-settings #reglages-${target.id} :is(${ROWS})`)[target.index];
      if (row) { pending.current = null; flash(row); } else if (++tries < 12) timer = setTimeout(find, 100);
    };
    find();
    return () => clearTimeout(timer);
  }, [active, phoneTarget.n]);
  const flash = (row) => {
    // A row found inside a folded block ("Other methods (advanced)") unfolds it first.
    for (let node = row.closest("details"); node; node = node.parentElement?.closest("details")) node.open = true;
    row.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    row.classList.remove("ny-settings-found");
    void row.offsetWidth;
    row.classList.add("ny-settings-found");
  };

  // "/" or Ctrl+F on the page: focus the settings search.
  useEffect(() => {
    const onKey = (event) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName) || event.target?.isContentEditable;
      if ((event.key === "/" && !typing) || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f")) {
        if (!searchInput.current) return;
        event.preventDefault();
        searchInput.current.focus();
        searchInput.current.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const results = useMemo(() => {
    const needle = fold(query.trim());
    if (!needle) return [];
    const words = needle.split(/\s+/);
    return searchIndex(phone ? indexRoot.current : root.current, meta).filter((item) => words.every((word) => item.text.includes(word))).slice(0, 30);
  }, [query, indexVersion, ids.join(",")]);
  useEffect(() => setCursor(0), [query]);

  const onSearchKey = (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!results.length) return;
      event.preventDefault();
      setCursor((index) => (index + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
    } else if (event.key === "Enter" && results[cursor]) {
      event.preventDefault();
      pick(results[cursor]);
    } else if (event.key === "Escape" && query) {
      event.preventDefault();
      setQuery("");
    }
  };
  const pick = (item) => { setQuery(""); open(item.section, item.index); };

  const groups = [];
  for (const item of meta) {
    const last = groups[groups.length - 1];
    if (last && last.title === item.group) last.items.push(item); else groups.push({ title: item.group, items: [item] });
  }
  const savedPill = (
    <span className={`ny-settings-saved${saved ? " shown" : ""}`} role="status" aria-live="polite">
      {saved && <><svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7.5 5.8 10 11 4" /></svg>{tr("common.saved")}</>}
    </span>
  );

  return (
    <div className={`ny-settings${phone ? " phone" : ""}${className ? ` ${className}` : ""}`} ref={root}>
      <aside className="ny-settings-side">
        {phone && phoneHeader ? <header className="ny-m-settings-top">
          <button type="button" className="ny-m-settings-round" aria-label={tr("shell.closeSettings")} onClick={phoneHeader.onClose}><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
          <h1 className="ny-settings-title">{title || tr("common.settings")}</h1>
          {phoneHeader.info ? <button type="button" className="ny-m-settings-round" aria-label={tr("common.about")} onClick={() => open(phoneHeader.info)}><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.5M12 7.6v.1" /></svg></button> : <span />}
        </header> : <h1 className="ny-settings-title">{title || tr("common.settings")}</h1>}
        <label className="ny-settings-search">
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg>
          <input ref={searchInput} type="search" value={query} onChange={(event) => setQuery(event.target.value)} onFocus={() => setIndexVersion((value) => value + 1)} onKeyDown={onSearchKey}
            placeholder={text.search} aria-label={text.searchLabel} aria-controls="ny-settings-results" aria-expanded={Boolean(query.trim())} role="combobox" aria-autocomplete="list"
            aria-activedescendant={results[cursor] ? `ny-settings-result-${cursor}` : undefined} autoComplete="off" spellCheck={false} />
          {!query && !phone && <kbd>/</kbd>}
        </label>
        {query.trim() ? (
          <ul className="ny-settings-results" id="ny-settings-results" role="listbox" aria-label={tr("shell.results")}>
            {results.length ? results.map((item, index) => (
              <li key={item.key} id={`ny-settings-result-${index}`} role="option" aria-selected={index === cursor} className={index === cursor ? "active" : ""}
                onPointerMove={() => setCursor(index)} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(item)}>
                <SettingsIcon id={item.section} />
                <span><strong>{item.label}</strong><small>{item.index >= 0 ? item.sectionTitle : tr("shell.section")}</small></span>
              </li>
            )) : <li className="ny-settings-empty" role="presentation">{text.empty}</li>}
          </ul>
        ) : !phone && (
          <div className="ny-settings-toc-wrap">
          <nav className="ny-settings-toc ny-scroll-fade" aria-label={text.nav} ref={tocRef}>
            {groups.map((group) => (
              <div className="ny-settings-group" key={group.title || group.items[0].id}>
                {group.title && <h3>{group.title}</h3>}
                {group.items.map((item) => (
                  <button type="button" key={item.id} className={active === item.id ? "active" : ""} aria-current={active === item.id ? "true" : undefined} onClick={() => open(item.id)}>
                    <SettingsIcon id={item.id} />
                    <span>{item.title}{item.badge && <i className={`ny-update-pin inline${item.isAlert ? " alert" : ""}`} role="img" aria-label={item.badge} />}</span>
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <ScrollArrows target={toc} edges={tocEdges} />
          </div>
        )}
      </aside>
      {phone ? (
        <PhoneSettings key={phoneTarget.n} initialId={phoneTarget.id} direct={phoneTarget.n === 0 && directOpen} sections={meta.map((item) => ({ ...item, icon: <SettingsIcon id={item.id} /> }))} onLink={open}
          renderSection={(id) => sections.find((section) => section.props.id === id) || null} backLabel={text.back} navLabel={text.nav}
          compact={compactPhone} top={phoneTop?.(open)} footer={phoneFooter} />
      ) : (
        <div className="ny-settings-body">
          {sections.map((section) => React.cloneElement(section, { key: section.props.id, hidden: section.props.id !== active }))}
        </div>
      )}
      {phone && searching && <div className="ny-settings-index" hidden aria-hidden="true" ref={indexRoot}>{sections}</div>}
      {savedPill}
    </div>
  );
}
