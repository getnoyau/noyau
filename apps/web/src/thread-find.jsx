// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";

const MAX_MATCHES = 500;
const highlights = typeof CSS !== "undefined" && CSS.highlights && typeof Highlight !== "undefined";

// Occurrences du texte cherché dans le fil, sous forme de plages (surlignées sans toucher au DOM de React).
function findRanges(root, query) {
  if (!root || !query) return [];
  const needle = query.toLocaleLowerCase();
  const ranges = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement?.closest("textarea, input, script, style, .thread-find, button:not(.tool-row-main, .tool-group-head, .agent-chat-exchange-marker)") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let node = walker.nextNode(); node && ranges.length < MAX_MATCHES; node = walker.nextNode()) {
    const text = node.nodeValue.toLocaleLowerCase();
    for (let index = text.indexOf(needle); index >= 0 && ranges.length < MAX_MATCHES; index = text.indexOf(needle, index + needle.length)) {
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + needle.length);
      ranges.push(range);
    }
  }
  return ranges;
}

function paint(ranges, current) {
  if (!highlights) return;
  CSS.highlights.set("thread-find", new Highlight(...ranges));
  if (ranges[current]) CSS.highlights.set("thread-find-current", new Highlight(ranges[current])); else CSS.highlights.delete("thread-find-current");
}

// Search hit opened from the palette: the conversation opens its find bar on the exact text of that message.
let pendingFind = null;
export function requestThreadFind({ sessionId, query, snippet = "" }) {
  pendingFind = { sessionId, query, snippet, until: Date.now() + 10_000 };
  window.dispatchEvent(new CustomEvent("noyau:open-find", { detail: { sessionId, query, snippet } }));
}
export function takeThreadFind(sessionId) {
  if (!pendingFind || pendingFind.sessionId !== sessionId || pendingFind.until < Date.now()) return null;
  const request = pendingFind;
  pendingFind = null;
  return request;
}

const fold = (text) => String(text || "").toLocaleLowerCase("fr").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const squash = (text) => String(text || "").replace(/\s+/g, " ").trim();
// The server matches words without accents: find the phrase or the longest word as it is written in the message.
export function findTerm(query, snippet) {
  const clean = squash(snippet).replace(/^…/, "");
  const phrase = squash(query);
  if (clean.toLocaleLowerCase().includes(phrase.toLocaleLowerCase())) return phrase;
  const words = phrase.split(" ").filter((word) => word.length > 1).sort((a, b) => b.length - a.length);
  for (const word of words) {
    let folded = "";
    const origin = [];
    for (let index = 0; index < clean.length; index++) { const part = fold(clean[index]); folded += part; for (let k = 0; k < part.length; k++) origin.push(index); }
    const at = folded.indexOf(fold(word));
    if (at >= 0) return clean.slice(origin[at], origin[at + fold(word).length - 1] + 1);
  }
  return words[0] || phrase;
}

// Occurrence whose surrounding block contains the hit's snippet text, or -1.
function pickRange(ranges, term, snippet) {
  const clean = squash(snippet).replace(/^…/, "").toLocaleLowerCase();
  const at = clean.indexOf(term.toLocaleLowerCase());
  const probe = at >= 0 ? clean.slice(Math.max(0, at - 12), at + term.length + 12) : clean.slice(0, 30);
  const index = ranges.findIndex((range) => squash(range.startContainer.parentElement?.closest("p, li, pre, blockquote, td, h1, h2, h3, h4, div")?.textContent).toLocaleLowerCase().includes(probe));
  return index;
}

function clearPaint() { if (highlights) { CSS.highlights.delete("thread-find"); CSS.highlights.delete("thread-find-current"); } }

// Ctrl+F (ou Cmd+F) dans la conversation : barre de recherche, Entrée / Maj+Entrée pour passer d'une occurrence à l'autre.
export function ThreadFind({ scope, feed, open, onOpenChange, request = null }) {
  const [query, setQuery] = useState("");
  const [count, setCount] = useState(0);
  const [current, setCurrent] = useState(0);
  const field = useRef(null);
  const ranges = useRef([]);
  const currentRef = useRef(0);
  currentRef.current = current;
  const target = useRef(null);

  useEffect(() => {
    if (!request?.query) return;
    const term = findTerm(request.query, request.snippet);
    target.current = { term, snippet: request.snippet, until: Date.now() + 8_000 };
    setQuery(term);
  }, [request]);

  useEffect(() => {
    const onKey = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "f") return;
      const section = scope.current;
      if (!section || !section.isConnected || section.getClientRects().length === 0) return;
      const active = document.activeElement;
      if (active && active !== document.body && !section.contains(active)) return;
      event.preventDefault();
      onOpenChange(true);
      requestAnimationFrame(() => { field.current?.focus(); field.current?.select(); });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [scope, onOpenChange]);

  // Recalcule à chaque frappe et quand le fil change (nouveaux messages, groupes dépliés).
  useEffect(() => {
    if (!open) { clearPaint(); ranges.current = []; return undefined; }
    let timer = 0;
    const run = (keepPosition) => {
      ranges.current = findRanges(feed.current, query.trim());
      const aim = target.current && target.current.until > Date.now() && target.current.term === query.trim() && ranges.current.length ? target.current : null;
      const hit = aim ? pickRange(ranges.current, aim.term, aim.snippet) : -1;
      // Keep aiming while older messages load; stop once the matching message is found.
      if (hit >= 0) target.current = null;
      const next = aim ? (hit >= 0 ? hit : ranges.current.length - 1) : keepPosition ? Math.min(currentRef.current, Math.max(0, ranges.current.length - 1)) : 0;
      setCount(ranges.current.length);
      setCurrent(next);
      paint(ranges.current, next);
      if (!keepPosition || aim) ranges.current[next]?.startContainer.parentElement?.scrollIntoView({ block: "center" });
    };
    timer = setTimeout(() => run(false), 80);
    const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(() => run(true), 200); });
    if (feed.current) observer.observe(feed.current, { childList: true, subtree: true, characterData: true });
    return () => { clearTimeout(timer); observer.disconnect(); };
  }, [open, query, feed]);

  useEffect(() => () => clearPaint(), []);

  const move = (step) => {
    const total = ranges.current.length;
    if (!total) return;
    const next = (currentRef.current + step + total) % total;
    setCurrent(next);
    paint(ranges.current, next);
    ranges.current[next].startContainer.parentElement?.scrollIntoView({ block: "center" });
  };
  const close = () => { onOpenChange(false); setQuery(""); };

  if (!open) return null;
  return <div className="thread-find" role="search">
    <AppIcon name="search" size={14}/>
    <input ref={field} type="search" value={query} placeholder={tr("common.searchConversation")} aria-label={tr("common.searchConversation")}
      onChange={(event) => setQuery(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") { event.preventDefault(); move(event.shiftKey ? -1 : 1); }
        else if (event.key === "Escape") { event.preventDefault(); close(); }
      }}/>
    <span className="thread-find-count" aria-live="polite">{query.trim() ? (count ? tr("common.of", current + 1, count >= MAX_MATCHES ? `${MAX_MATCHES}+` : count) : tr("common.noResults")) : ""}</span>
    <button type="button" onClick={() => move(-1)} disabled={!count} aria-label={tr("threads.previousMatchOccurrence")} title={tr("threads.previousMatchShiftEnter")}>↑</button>
    <button type="button" onClick={() => move(1)} disabled={!count} aria-label={tr("threads.nextMatchOccurrence")} title={tr("threads.nextMatchEnter")}>↓</button>
    <button type="button" className="thread-find-close" onClick={close} aria-label={tr("threads.closeSearch")} title={tr("threads.closeEsc")}><AppIcon name="close" size={13}/><span>{tr("common.cancel")}</span></button>
  </div>;
}
