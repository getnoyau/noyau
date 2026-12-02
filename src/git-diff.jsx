// SPDX-License-Identifier: AGPL-3.0-only
// Affichage d'un fichier de diff: unifié ou côte à côte, mots modifiés, coloration, commentaires sur une plage de lignes.
import React, { useMemo, useState } from "react";
import { tr } from "./i18n.js";
import { countHits, languageFromPath, pairChanges, parsePatch, segmentLine, splitRows, tokenize, wordChange } from "./git-utils.js";

const STATUS = { added: "A", deleted: "D", renamed: "R", modified: "M", untracked: "A" };
const STATUS_LABEL = { added: "Ajouté", deleted: "Supprimé", renamed: "Renommé", modified: "Modifié", untracked: "Nouveau" };

export function StatusMark({ status }) {
  return <em className={`git-status git-status-${status || "modified"}`} title={tr(STATUS_LABEL[status] || "Modifié")}>{STATUS[status] || "M"}</em>;
}

function Line({ text, lang, change, query }) {
  const segments = useMemo(() => segmentLine(text, { tokens: tokenize(text, lang), change, query }), [text, lang, change, query]);
  return <code>{segments.map((segment, index) => segment.cls ? <span key={index} className={segment.cls}>{segment.text}</span> : <React.Fragment key={index}>{segment.text}</React.Fragment>)}</code>;
}

function CommentForm({ onSubmit, onCancel, initial = "" }) {
  const [text, setText] = useState(initial);
  const submit = () => { if (text.trim()) onSubmit(text.trim()); };
  return (
    <div className="git-comment-form">
      <textarea autoFocus value={text} onChange={(event) => setText(event.target.value)} placeholder={tr("Remarque pour l'agent sur ces lignes")} onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); submit(); } if (event.key === "Escape") { event.stopPropagation(); onCancel(); } }}/>
      <div><small>{tr("Ctrl+Entrée pour ajouter")}</small><button type="button" className="git-button" onClick={onCancel}>{tr("Annuler")}</button><button type="button" className="git-button primary" disabled={!text.trim()} onClick={submit}>{tr("Ajouter")}</button></div>
    </div>
  );
}

function CommentNote({ comment, onRemove }) {
  return (
    <div className="git-comment-note">
      <span className="git-comment-where">{comment.start === comment.end ? tr("Ligne {0}", comment.start) : tr("Lignes {0}-{1}", comment.start, comment.end)}</span>
      <p>{comment.text}</p>
      {onRemove && <button type="button" className="git-icon-button" aria-label={tr("Retirer la remarque")} onClick={() => onRemove(comment.id)}>×</button>}
    </div>
  );
}

// Une ligne commentable porte un côté (old/new) et un numéro; un clic choisit, Maj+clic étend la plage.
function useSelection() {
  const [selection, setSelection] = useState(null);
  const pick = (side, number, extend) => setSelection((current) => extend && current && current.side === side ? { side, start: Math.min(current.anchor, number), end: Math.max(current.anchor, number), anchor: current.anchor, open: true } : { side, start: number, end: number, anchor: number, open: true });
  return [selection, pick, () => setSelection(null)];
}
const inSelection = (selection, side, number) => selection && selection.side === side && number >= selection.start && number <= selection.end;

export function DiffFile({ file, layout = "unified", wrap = false, query = "", comments = [], onComment, onRemoveComment, collapsed, onToggle, viewed, onViewed, changedSinceViewed, onOpenFile, refLabel, actions }) {
  const rows = useMemo(() => parsePatch(file.patch), [file.patch]);
  const pairs = useMemo(() => pairChanges(rows), [rows]);
  const split = useMemo(() => layout === "split" ? splitRows(rows) : null, [rows, layout]);
  const lang = languageFromPath(file.path);
  const [selection, pick, clear] = useSelection();
  const hits = query ? rows.reduce((sum, row) => sum + (row.kind === "hunk" ? 0 : countHits(row.text, query)), 0) : 0;
  const binary = !rows.length && /Binary files|binaire/i.test(file.patch || "");
  const commentsFor = (side, number) => comments.filter((comment) => comment.side === side && comment.end === number);
  const codeFor = (side, start, end) => rows.filter((row) => row.kind !== "hunk" && (side === "old" ? row.oldNo : row.newNo) >= start && (side === "old" ? row.oldNo : row.newNo) <= end && (side === "old" ? row.kind !== "add" : row.kind !== "del")).map((row) => row.text).join("\n");
  const addComment = (text) => { onComment?.({ id: globalThis.crypto?.randomUUID?.() || String(Math.random()), file: file.path, side: selection.side, start: selection.start, end: selection.end, text, code: codeFor(selection.side, selection.start, selection.end), ref: refLabel || null }); clear(); };
  const commentable = Boolean(onComment);

  const gutter = (side, number, kind) => number === undefined ? <span className="git-ln"/> : (
    <button type="button" className="git-ln" tabIndex={commentable ? 0 : -1} disabled={!commentable} aria-label={tr("Commenter la ligne {0}", number)} onClick={(event) => pick(side, number, event.shiftKey)} data-kind={kind}>{number}</button>
  );
  const after = (side, number) => {
    const notes = commentsFor(side, number);
    const open = selection?.open && selection.side === side && selection.end === number;
    if (!notes.length && !open) return null;
    return <div className="git-inline">{notes.map((comment) => <CommentNote key={comment.id} comment={comment} onRemove={onRemoveComment}/>)}{open && <CommentForm onSubmit={addComment} onCancel={clear}/>}</div>;
  };

  const unified = () => rows.map((row, index) => {
    if (row.kind === "hunk") return <div key={index} className="git-row git-hunk"><span className="git-ln"/><span className="git-ln"/><code>{row.text.replace(/ @@.*$/, " @@")}<i>{row.context}</i></code></div>;
    const side = row.kind === "del" ? "old" : "new";
    const number = side === "old" ? row.oldNo : row.newNo;
    return (
      <React.Fragment key={index}>
        <div className={`git-row git-${row.kind}${inSelection(selection, side, number) ? " selected" : ""}`}>
          {gutter("old", row.kind === "add" ? undefined : row.oldNo, row.kind)}
          {gutter("new", row.kind === "del" ? undefined : row.newNo, row.kind)}
          <span className="git-sign" aria-hidden="true">{row.kind === "add" ? "+" : row.kind === "del" ? "−" : ""}</span>
          <Line text={row.text} lang={lang} change={pairs.get(index)} query={query}/>
        </div>
        {after(side, number)}
        {row.kind === "ctx" && after("old", row.oldNo)}
      </React.Fragment>
    );
  });

  const half = (cell, side, other) => {
    if (!cell) return <div className="git-half git-half-empty"><span className="git-ln"/><code/></div>;
    const number = side === "old" ? cell.oldNo : cell.newNo;
    const kind = cell.kind === "ctx" ? "ctx" : side === "old" ? "del" : "add";
    const change = other && cell.kind !== "ctx" ? wordChange(side === "old" ? cell.text : other.text, side === "old" ? other.text : cell.text)?.[side === "old" ? "old" : "new"] : null;
    return <div className={`git-half git-${kind}${inSelection(selection, side, number) ? " selected" : ""}`}>{gutter(side, number, kind)}<Line text={cell.text} lang={lang} change={change} query={query}/></div>;
  };
  const sideBySide = () => split.map((pair, index) => {
    if (pair.kind === "hunk") return <div key={index} className="git-row git-hunk git-split-row"><code>{pair.left.text.replace(/ @@.*$/, " @@")}<i>{pair.left.context}</i></code></div>;
    const leftNo = pair.left?.oldNo, rightNo = pair.right?.newNo;
    return (
      <React.Fragment key={index}>
        <div className="git-split-row">{half(pair.left, "old", pair.right)}{half(pair.right, "new", pair.left)}</div>
        {pair.left && after("old", leftNo)}
        {pair.right && after("new", rightNo)}
      </React.Fragment>
    );
  });

  const commentCount = comments.length;
  return (
    <section className={`git-file${collapsed ? " collapsed" : ""}${viewed ? " viewed" : ""}`} data-path={file.path} data-hits={hits || undefined}>
      <header className="git-file-head">
        <button type="button" className="git-file-toggle" aria-expanded={!collapsed} onClick={onToggle}>
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="m9 6 6 6-6 6"/></svg>
          <StatusMark status={file.status}/>
          <span className="git-file-path" title={file.path}>{file.oldPath && file.oldPath !== file.path ? <><s>{file.oldPath}</s> → </> : null}<span className="git-dir">{file.path.includes("/") ? `${file.path.slice(0, file.path.lastIndexOf("/") + 1)}` : ""}</span><b>{file.path.split("/").pop()}</b></span>
        </button>
        <span className="git-file-meta">
          {changedSinceViewed && <span className="git-pill warn">{tr("Modifié depuis la relecture")}</span>}
          {commentCount > 0 && <span className="git-pill">{commentCount === 1 ? tr("1 remarque") : tr("{0} remarques", commentCount)}</span>}
          {hits > 0 && <span className="git-pill accent">{hits === 1 ? tr("1 résultat") : tr("{0} résultats", hits)}</span>}
          <span className="git-counts"><i className="add">+{file.added ?? 0}</i><i className="del">−{file.removed ?? 0}</i></span>
          {actions}
          {onOpenFile && file.status !== "deleted" && <button type="button" className="git-icon-button" title={tr("Ouvrir le fichier")} aria-label={tr("Ouvrir {0}", file.path)} onClick={() => onOpenFile(file.path)}><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M14 3h7v7M10 14 21 3M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/></svg></button>}
          {onViewed && <label className="git-viewed"><input type="checkbox" checked={Boolean(viewed)} onChange={(event) => onViewed(event.target.checked)}/>{tr("Vu")}</label>}
        </span>
      </header>
      {!collapsed && (
        <div className={`git-code${wrap ? " wrap" : ""}${layout === "split" ? " split" : ""}`}>
          {binary ? <p className="git-note">{tr("Fichier binaire : aperçu impossible.")}</p>
            : !rows.length ? <p className="git-note">{file.status === "renamed" ? tr("Renommé sans changement de contenu.") : tr("Aucune ligne modifiée (mode ou espaces).")}</p>
            : layout === "split" ? sideBySide() : unified()}
          {file.truncated && <p className="git-note">{tr("Diff tronqué : fichier trop long.")}</p>}
        </div>
      )}
    </section>
  );
}
