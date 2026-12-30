// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { tr, trKey } from "./i18n.js";

// Limited, sanitized formatting: the script may come from another shared profile, no attribute or active tag gets through.
const BLOCKS = new Set(["P", "DIV", "UL", "OL", "LI", "H2", "H3", "BLOCKQUOTE", "TABLE", "THEAD", "TBODY", "TR", "TD", "TH"]);
const INLINE = new Set(["B", "STRONG", "I", "EM", "U", "BR", "FONT", "SPAN"]);

function escapeText(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function scriptHtml(value) {
  const raw = String(value || "");
  if (!raw) return "";
  // Old plain-text script: line breaks are kept.
  if (!/<[a-z][\s\S]*>/i.test(raw)) return raw.split("\n").map((line) => `<div>${escapeText(line) || "<br>"}</div>`).join("");
  const doc = new DOMParser().parseFromString(`<body>${raw}</body>`, "text/html");
  const clean = (node, out) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) { out.appendChild(out.ownerDocument.createTextNode(child.textContent)); continue; }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = child.tagName;
      if (!BLOCKS.has(tag) && !INLINE.has(tag)) { clean(child, out); continue; }
      const copy = out.ownerDocument.createElement(tag === "SPAN" ? "span" : tag.toLowerCase());
      const size = tag === "FONT" ? child.getAttribute("size") : null;
      if (size && /^[1-7]$/.test(size)) copy.setAttribute("size", size);
      out.appendChild(copy);
      clean(child, copy);
    }
  };
  const target = document.implementation.createHTMLDocument("").body;
  clean(doc.body, target);
  return target.innerHTML;
}

export function scriptWords(html) {
  const text = new DOMParser().parseFromString(`<body>${scriptHtml(html)}</body>`, "text/html").body.innerText ?? "";
  return (text.trim().match(/\S+/g) || []).length;
}

const SIZES = [["2", trKey("appearance.small")], ["3", trKey("common.normal")], ["5", trKey("appearance.large")], ["6", trKey("misc.extraLarge")]];

const cellOf = (node, root) => {
  for (let current = node?.nodeType === 1 ? node : node?.parentElement; current && current !== root; current = current.parentElement) {
    if (current.tagName === "TD" || current.tagName === "TH") return current;
  }
  return null;
};
const newCell = (doc) => { const cell = doc.createElement("td"); cell.appendChild(doc.createElement("br")); return cell; };
const placeCaret = (cell) => {
  if (!cell) return;
  const range = document.createRange();
  range.selectNodeContents(cell);
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
};

export function RichScriptEditor({ label, value, title, onSave, placeholder, unsaved = false }) {
  const box = useRef(null);
  const editor = useRef(null);
  const [state, setState] = useState("saved");
  const [full, setFull] = useState(false);
  const [count, setCount] = useState(() => scriptWords(value));
  const [marks, setMarks] = useState({});
  const [cell, setCell] = useState(null);
  const lastSaved = useRef(scriptHtml(value));
  const typed = useRef(null);
  const timer = useRef(null);

  useEffect(() => {
    const html = scriptHtml(value);
    if (editor.current && state === "saved" && html !== editor.current.innerHTML && document.activeElement !== editor.current) {
      editor.current.innerHTML = html;
      lastSaved.current = html;
      setCount(scriptWords(html));
    }
  }, [value]);

  function save() {
    clearTimeout(timer.current);
    // Unmounting clears the editor ref before the last save runs: the text then comes from the last keystroke.
    const html = editor.current ? scriptHtml(editor.current.innerHTML) : typed.current === null ? lastSaved.current : scriptHtml(typed.current);
    typed.current = null;
    if (html !== lastSaved.current) { lastSaved.current = html; onSave(html); }
    setState("saved");
  }
  useEffect(() => () => save(), []);

  function changed() {
    setState("dirty");
    typed.current = editor.current?.innerHTML ?? null;
    setCount((editor.current?.innerText.trim().match(/\S+/g) || []).length);
    clearTimeout(timer.current);
    timer.current = setTimeout(save, 800);
  }
  function refreshMarks() {
    setCell(cellOf(window.getSelection()?.anchorNode, editor.current));
    try {
      setMarks({ bold: document.queryCommandState("bold"), italic: document.queryCommandState("italic"), underline: document.queryCommandState("underline"), size: document.queryCommandValue("fontSize") || "3", list: document.queryCommandState("insertUnorderedList") });
    } catch {}
  }
  function format(command, arg) {
    editor.current?.focus();
    document.execCommand("styleWithCSS", false, false);
    document.execCommand(command, false, arg);
    refreshMarks();
    changed();
  }

  function insertTable() {
    editor.current?.focus();
    const rows = Array.from({ length: 3 }, () => `<tr>${"<td><br></td>".repeat(3)}</tr>`).join("");
    document.execCommand("insertHTML", false, `<table><tbody>${rows}</tbody></table><div><br></div>`);
    refreshMarks();
    changed();
  }
  // Rows and columns handled in the DOM: execCommand cannot do tables.
  function editTable(action) {
    const current = cell && editor.current?.contains(cell) ? cell : null;
    if (!current) return;
    const row = current.parentElement;
    const table = current.closest("table");
    const index = [...row.children].indexOf(current);
    const doc = editor.current.ownerDocument;
    let focus = current;
    if (action === "row-after") {
      const next = doc.createElement("tr");
      for (let i = 0; i < row.children.length; i += 1) next.appendChild(newCell(doc));
      row.after(next); focus = next.children[index];
    } else if (action === "col-after") {
      for (const line of table.querySelectorAll("tr")) {
        const added = newCell(doc);
        const ref = line.children[index];
        if (ref) ref.after(added); else line.appendChild(added);
        if (line === row) focus = added;
      }
    } else if (action === "row-remove") {
      const sibling = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      if (!sibling) { table.remove(); focus = null; } else focus = sibling.children[Math.min(index, sibling.children.length - 1)];
    } else if (action === "col-remove") {
      for (const line of table.querySelectorAll("tr")) line.children[index]?.remove();
      if (!table.querySelector("td, th")) { table.remove(); focus = null; } else focus = row.children[Math.min(index, row.children.length - 1)];
    } else if (action === "table-remove") {
      table.remove(); focus = null;
    }
    if (focus) placeCaret(focus); else editor.current.focus();
    refreshMarks();
    changed();
  }
  // Tab moves to the next cell (and adds a row at the end of the table), Shift+Tab goes back.
  function tableKey(event) {
    const current = cellOf(window.getSelection()?.anchorNode, editor.current);
    if (!current || event.key !== "Tab") return false;
    event.preventDefault();
    const cells = [...current.closest("table").querySelectorAll("td, th")];
    const position = cells.indexOf(current);
    if (event.shiftKey) { placeCaret(cells[Math.max(0, position - 1)]); return true; }
    if (position < cells.length - 1) { placeCaret(cells[position + 1]); return true; }
    setCell(current);
    const row = current.parentElement;
    const doc = editor.current.ownerDocument;
    const next = doc.createElement("tr");
    for (let i = 0; i < row.children.length; i += 1) next.appendChild(newCell(doc));
    row.after(next);
    placeCaret(next.children[0]);
    refreshMarks();
    changed();
    return true;
  }

  // Real fullscreen (browser API), with an overlay fallback where it is missing (iPhone).
  async function toggleFull() {
    if (full) {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      setFull(false);
      return;
    }
    setFull(true);
    if (box.current?.requestFullscreen) await box.current.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
  }
  useEffect(() => {
    const sync = () => { if (!document.fullscreenElement) setFull(false); };
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  useEffect(() => {
    if (!full) return undefined;
    const escape = (event) => event.key === "Escape" && !document.fullscreenElement && setFull(false);
    document.addEventListener("keydown", escape);
    document.body.classList.add("script-fullscreen");
    return () => { document.removeEventListener("keydown", escape); document.body.classList.remove("script-fullscreen"); };
  }, [full]);

  const tool = (command, text, name, active) => (
    <button type="button" className={`rs-tool ${name}`} aria-pressed={Boolean(active)} title={text} aria-label={text} onMouseDown={(event) => event.preventDefault()} onClick={() => format(command)}>{name === "bold" ? "B" : name === "italic" ? "I" : name === "underline" ? "U" : "•"}</button>
  );
  return (
    <div ref={box} className={`tracker-script ${full ? "full" : ""}`}>
      <div className="tracker-script-bar">
        <strong>{full ? title : label}</strong>
        <small>{tr("rich.wordsMinSpoken", count, Math.max(1, Math.round(count / 150)))}</small>
        <em>{state === "dirty" ? tr("rich.edited") : unsaved ? tr("notes.notSaved") : tr("common.saved")}</em>
        <button type="button" className="ghost" onClick={toggleFull}>{full ? tr("common.exitFullscreen") : tr("common.fullScreen")}</button>
      </div>
      <div className="rs-toolbar" role="toolbar" aria-label={tr("common.formatting")}>
        {tool("bold", tr("rich.bold"), "bold", marks.bold)}
        {tool("italic", tr("rich.italic"), "italic", marks.italic)}
        {tool("underline", tr("rich.underline"), "underline", marks.underline)}
        <select value={SIZES.some(([size]) => size === String(marks.size)) ? String(marks.size) : "3"} onMouseDown={() => refreshMarks()} onChange={(event) => format("fontSize", event.target.value)} aria-label={tr("rich.textSize")}>
          {SIZES.map(([size, name]) => <option key={size} value={size}>{tr(name)}</option>)}
        </select>
        {tool("insertUnorderedList", tr("rich.bulletedList"), "list", marks.list)}
        <button type="button" className="rs-tool rs-text" title={tr("rich.insertTable")} onMouseDown={(event) => event.preventDefault()} onClick={insertTable}>{tr("rich.table")}</button>
        {cell && <span className="rs-table-tools">
          {[["row-after", tr("rich.row")], ["col-after", tr("rich.column")], ["row-remove", tr("rich.row2")], ["col-remove", tr("rich.column2")], ["table-remove", tr("rich.deleteTable")]].map(([action, text]) => (
            <button key={action} type="button" className={`rs-tool rs-text${action === "table-remove" ? " danger" : ""}`} onMouseDown={(event) => event.preventDefault()} onClick={() => editTable(action)}>{text}</button>
          ))}
        </span>}
      </div>
      <div
        ref={editor}
        className="rs-editor"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        spellCheck
        data-placeholder={placeholder || tr("rich.writeScriptHereHookOutline")}
        onInput={changed}
        onBlur={save}
        onKeyUp={refreshMarks}
        onMouseUp={refreshMarks}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); save(); return; }
          tableKey(event);
        }}
        onPaste={(event) => {
          // Paste without the source page styles.
          event.preventDefault();
          document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
        }}
      />
    </div>
  );
}
