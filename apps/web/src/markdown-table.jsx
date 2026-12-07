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
  if (format === "aligned") {
    if (!rows.length) return "";
    const cols = Math.max(...rows.map((row) => row.length));
    const widths = Array.from({ length: cols }, (_, c) => Math.max(1, ...rows.map((row) => (row[c] || "").length)));
    const fmt = (row) => widths.map((w, c) => (row[c] || "").padEnd(w, " ")).join("  |  ").trimEnd();
    const [head = [], ...body] = rows;
    const rule = widths.map((w) => "-".repeat(w)).join("--+--");
    return [fmt(head), rule, ...body.map(fmt)].join("\n");
  }
  const [head = [], ...body] = rows;
  const line = (row) => `| ${row.map((cell) => cell.replace(/\|/g, "\\|")).join(" | ")} |`;
  return [line(head), line(head.map(() => "---")), ...body.map(line)].join("\n");
}

async function tableToPngBlob(tableEl) {
  const rows = tableRows(tableEl);
  if (!rows.length) return null;
  const style = getComputedStyle(tableEl);
  const bg = style.getPropertyValue("--ny-surface").trim() || "#111513";
  const headBg = style.getPropertyValue("--ny-surface-raised").trim() || "#19201d";
  const text = style.getPropertyValue("--ny-text").trim() || "#e8ece9";
  const border = style.getPropertyValue("--ny-border-subtle").trim() || "rgba(255,255,255,0.12)";
  const font = `13px ${style.fontFamily || "system-ui, sans-serif"}`;
  const boldFont = `600 13px ${style.fontFamily || "system-ui, sans-serif"}`;
  const padX = 14;
  const rowH = 34;
  const measure = document.createElement("canvas").getContext("2d");
  if (!measure) return null;
  const cols = Math.max(...rows.map((r) => r.length));
  const colW = Array.from({ length: cols }, (_, c) => {
    let max = 48;
    rows.forEach((row, r) => {
      measure.font = r === 0 ? boldFont : font;
      max = Math.max(max, Math.ceil(measure.measureText(row[c] || "").width) + padX * 2);
    });
    return Math.min(max, 360);
  });
  const width = colW.reduce((a, b) => a + b, 0);
  const height = rows.length * rowH;
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  rows.forEach((row, r) => {
    const y = r * rowH;
    if (r === 0) { ctx.fillStyle = headBg; ctx.fillRect(0, y, width, rowH); }
    ctx.strokeStyle = border;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, y + rowH - 0.5); ctx.lineTo(width, y + rowH - 0.5); ctx.stroke();
    let x = 0;
    colW.forEach((w, c) => {
      ctx.font = r === 0 ? boldFont : font;
      ctx.fillStyle = text;
      ctx.textBaseline = "middle";
      const val = row[c] || "";
      ctx.save();
      ctx.beginPath(); ctx.rect(x + padX, y, w - padX * 2, rowH); ctx.clip();
      ctx.fillText(val, x + padX, y + rowH / 2);
      ctx.restore();
      if (c > 0) { ctx.beginPath(); ctx.moveTo(x + 0.5, y); ctx.lineTo(x + 0.5, y + rowH); ctx.stroke(); }
      x += w;
    });
  });
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

// Thread table: clean horizontal scroll and copy in the chosen format (Markdown, aligned text, spreadsheet, CSV, PNG).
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
  function flash(ok) {
    setState(ok ? "copied" : "failed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState(""), 2000);
  }
  async function copy(format) {
    setOpen(false);
    const done = table.current ? await writeClipboard(tableAs(tableRows(table.current), format)).catch(() => false) : false;
    flash(done);
  }
  async function copyPng() {
    setOpen(false);
    try {
      const blob = table.current ? await tableToPngBlob(table.current) : null;
      if (!blob) { flash(false); return; }
      if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        flash(true);
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = "table.png"; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      flash(true);
    } catch {
      flash(false);
    }
  }
  return <div className="ny-table">
    <div className="ny-table-tools" ref={menu}>
      <button type="button" className={`ny-table-copy ${state}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <AppIcon name={state === "copied" ? "check" : "copy"} size={12}/>
        {state === "copied" ? tr("markdown.tableCopied") : state === "failed" ? tr("common.copyRefused") : tr("markdown.copyTable")}
      </button>
      {open && <div className="ny-table-menu" role="menu">
        <button type="button" role="menuitem" onClick={() => copy("markdown")}>{tr("markdown.markdown")}</button>
        <button type="button" role="menuitem" onClick={() => copy("aligned")}>{tr("markdown.alignedText")}</button>
        <button type="button" role="menuitem" onClick={() => copy("tsv")}>{tr("markdown.spreadsheet")}</button>
        <button type="button" role="menuitem" onClick={() => copy("csv")}>{tr("markdown.csv")}</button>
        <button type="button" role="menuitem" onClick={copyPng}>{tr("markdown.pngImage")}</button>
      </div>}
    </div>
    <div className="ny-table-scroll"><table ref={table} {...props}>{children}</table></div>
  </div>;
}
