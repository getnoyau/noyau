// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { writeClipboard } from "./copy-text.js";
import { tr } from "./i18n.js";
import "./markdown-table.css";

const cellText = (cell) => cell.innerText.replace(/\s*\n\s*/g, " ").trim();
const tableRows = (table) => [...table.rows].map((row) => [...row.cells].map(cellText));

export function tableAs(rows, format) {
  if (format === "tsv") return rows.map((row) => row.map((cell) => cell.replace(/\t/g, " ")).join("\t")).join("\n");
  if (format === "csv") return rows.map((row) => row.map((cell) => /[",\n;]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell).join(",")).join("\n");
  const [head = [], ...body] = rows;
  const line = (row) => `| ${row.map((cell) => cell.replace(/\|/g, "\\|")).join(" | ")} |`;
  return [line(head), line(head.map(() => "---")), ...body.map(line)].join("\n");
}

// Tableau du fil : défilement horizontal propre et copie au format voulu (Markdown, tableur, CSV).
export function MarkdownTable({ node, children, ...props }) {
  const table = useRef(null);
  const menu = useRef(null);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState("");
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => { if (!menu.current?.contains(event.target)) setOpen(false); };
    const escape = (event) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape); };
  }, [open]);
  async function copy(format) {
    setOpen(false);
    const done = table.current ? await writeClipboard(tableAs(tableRows(table.current), format)).catch(() => false) : false;
    setState(done ? "copied" : "failed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState(""), 2000);
  }
  return <div className="ny-table">
    <div className="ny-table-tools" ref={menu}>
      <button type="button" className={`ny-table-copy ${state}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <AppIcon name={state === "copied" ? "check" : "copy"} size={12}/>
        {state === "copied" ? tr("markdown.tableCopied") : state === "failed" ? tr("common.copyRefused") : tr("markdown.copyTable")}
      </button>
      {open && <div className="ny-table-menu" role="menu">
        <button type="button" role="menuitem" onClick={() => copy("markdown")}>{tr("markdown.markdown")}</button>
        <button type="button" role="menuitem" onClick={() => copy("tsv")}>{tr("markdown.spreadsheet")}</button>
        <button type="button" role="menuitem" onClick={() => copy("csv")}>{tr("markdown.csv")}</button>
      </div>}
    </div>
    <div className="ny-table-scroll"><table ref={table} {...props}>{children}</table></div>
  </div>;
}
