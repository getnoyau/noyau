// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr } from "../../i18n.js";

export function buildPhoneKeyActions({
  session,
  voice,
  uploading,
  restarting,
  attachFile,
  pasteClipboard,
  toggleDictation,
  copyTerminal,
  openSnapshot,
  pasteImageOnly,
  onOpenTodoPicker,
  restart,
  openVsCode,
  onOpenCreateFile,
}) {
  const icon = (d) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;
  const dictating = voice?.dictation === session.id;
  return [
    { id: "attach", group: "top", label: uploading ? tr("terminal.uploading") : tr("terminal.attachPhotoFile"), short: tr("common.attach"), icon: icon("M8.5 12.5l6-6a3 3 0 0 1 4.2 4.2l-7.6 7.6a5 5 0 0 1-7-7L10 5.5"), file: attachFile, disabled: uploading },
    { id: "paste", group: "top", label: tr("common.paste"), icon: icon("M5 5h14v16H5zM9 5V3h6v2M9 12h6M9 16h4"), onSelect: pasteClipboard },
    { id: "dictate", group: "top", label: dictating ? tr("common.stopDictation") : tr("terminal.dictateInsteadTyping"), short: dictating ? tr("common.stopVerb") : tr("common.dictate"), icon: icon("M9 3h6v11H9zM5 11a7 7 0 0 0 14 0M12 18v3M9 21h6"), onSelect: toggleDictation, selected: dictating },
    { id: "copy", group: "screen", label: tr("terminal.copyScreen"), icon: icon("M9 9h11v11H9zM15 5.5V4H4v11h1.5"), onSelect: copyTerminal },
    { id: "snapshot", group: "screen", label: tr("terminal.screenText"), icon: icon("M6 4h8l4 4v12H6zM14 4v4h4M9 13h6M9 16.5h4"), onSelect: openSnapshot },
    { id: "paste-image", group: "screen", label: tr("terminal.pasteClipboardImage"), icon: icon("M4 5h16v14H4zM8.5 10.5h.01M20 15l-5-5-9 9"), onSelect: pasteImageOnly, disabled: uploading },
    { id: "todo", group: "agent", label: tr("common.tagTask"), icon: <b aria-hidden="true">✱</b>, onSelect: onOpenTodoPicker },
    session.managed && { id: "restart", group: "agent", label: restarting ? tr("common.restarting") : tr("terminal.restartAgent"), icon: icon("M20 11a8 8 0 1 0-2.3 6.2M20 5v6h-6"), onSelect: restart, disabled: restarting },
    { id: "editor", group: "agent", label: tr("common.work"), hint: tr("common.editorSshClone"), icon: icon("M16 3l5 3v12l-5 3-9-8 9-7zM7 13l-4 3V8l4 3"), onSelect: openVsCode },
    { id: "create-file", group: "create", label: tr("terminal.createTextFileDirectly"), icon: icon("M14 3H6v18h12V7zM14 3v4h4M12 11v6M9 14h6"), onSelect: onOpenCreateFile },
  ].filter(Boolean);
}

export function TerminalKeyRow({
  session,
  voice,
  uploading,
  restarting,
  ctrl,
  alt,
  tapKey,
  openVsCode,
  toggleDictation,
  onShowKeyboard,
  attachFile,
  onOpenCreateFile,
  pasteImageOnly,
  restart,
  onOpenTodoPicker,
  openSnapshot,
  copyTerminal,
  pasteClipboard,
  pressSpecial,
  toggleModifier,
}) {
  return (
    <div className="key-row" role="toolbar" aria-label={tr("terminal.terminalKeys")}>
      <button type="button" className="vscode-key" {...tapKey(openVsCode)} aria-label={tr("terminal.workEditorSshClone")} title={tr("terminal.workVsCodeSshClone")}>
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
          <path d="M23.15 2.587L18.21.21a1.494 1.494 0 0 0-1.705.29l-9.46 8.63-4.12-3.128a.999.999 0 0 0-1.276.057L.327 7.261A1 1 0 0 0 .326 8.74L3.899 12 .326 15.26a1 1 0 0 0 .001 1.479L1.65 17.94a.999.999 0 0 0 1.276.057l4.12-3.128 9.46 8.63a1.492 1.492 0 0 0 1.704.29l4.942-2.377A1.5 1.5 0 0 0 24 20.06V3.939a1.5 1.5 0 0 0-.85-1.352zm-5.146 14.861L10.826 12l7.178-5.448v10.896z" />
        </svg>
      </button>
      <button
        className={`dictate-key ${voice?.dictation === session.id ? "selected" : ""}`}
        {...tapKey(toggleDictation)}
        aria-pressed={voice?.dictation === session.id}
        aria-label={tr("terminal.dictateInsteadTyping")}
        title={voice?.dictation === session.id ? tr("terminal.dictationWhatSayWrittenHere") : tr("terminal.dictateSpeakInsteadTypingWithout")}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" /></svg>
      </button>
      <button className="keyboard-key" {...tapKey(onShowKeyboard)} aria-label={tr("terminal.showKeyboard")} title={tr("terminal.showKeyboard")}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12" rx="2" /><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6 13.5h.01M9.5 13.5h6.5" /></svg>
      </button>
      <label className={`upload-key ${uploading ? "disabled" : ""}`} aria-label={tr("terminal.attachPhotoFile")} title={tr("terminal.uploadFileDevice")}>
        <input type="file" onChange={attachFile} disabled={uploading} />
        <span>{uploading ? "…" : "＋"}</span>
      </label>
      <button type="button" className="create-file-key" {...tapKey(onOpenCreateFile)} aria-label={tr("terminal.createTextFileDirectly")} title={tr("terminal.createOneMoreTextFiles")}>
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="12" y1="18" x2="12" y2="12" />
          <line x1="9" y1="15" x2="15" y2="15" />
        </svg>
      </button>
      <button type="button" className={`paste-image-key ${uploading ? "disabled" : ""}`} {...tapKey(pasteImageOnly)} aria-label={tr("terminal.pasteClipboardImage")} title={tr("terminal.pasteImageScreenshotStraightClipboard")} disabled={uploading}>
        {uploading ? "…" : (
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <polyline points="21 15 16 10 5 21" />
          </svg>
        )}
      </button>
      <span className="key-sep" aria-hidden="true" />
      {session.managed && (
        <button className="restart-key" {...tapKey(restart)} aria-label={tr("terminal.restartAgent")} title={tr("terminal.restartAgent")}>
          {restarting ? "…" : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.2M20 5v6h-6" /></svg>}
        </button>
      )}
      <button className="todo-key" {...tapKey(onOpenTodoPicker)} aria-label={tr("common.tagTask")} title={tr("terminal.tagTaskSendsReferenceText")}>✱</button>
      <button className="text-key" {...tapKey(openSnapshot)} aria-label={tr("terminal.screenText")} title={tr("terminal.screenText")}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h8l4 4v12H6z" /><path d="M14 4v4h4M9 13h6M9 16.5h4" /></svg>
      </button>
      <button className="copy-key" {...tapKey(copyTerminal)} aria-label={tr("terminal.copyScreen")} title={tr("terminal.copyScreen")}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M15 5.5A1.5 1.5 0 0 0 13.5 4h-8A1.5 1.5 0 0 0 4 5.5v8A1.5 1.5 0 0 0 5.5 15" /></svg>
      </button>
      <button className="paste-key" {...tapKey(pasteClipboard)} aria-label={tr("common.paste")} title={tr("common.paste")}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="16" rx="2" /><path d="M9 5V3.8A.8.8 0 0 1 9.8 3h4.4a.8.8 0 0 1 .8.8V5M9 12h6M9 16h4" /></svg>
      </button>
      <span className="key-sep" aria-hidden="true" />
      <button {...tapKey(() => pressSpecial("Escape"))} title={tr("terminal.escapeTranslatedKeyName")}>{tr("terminal.esc")}</button>
      <button className={ctrl ? "selected" : ""} {...tapKey(() => toggleModifier("ctrl"))} aria-pressed={ctrl} title={tr("terminal.ctrlAppliesNextKey")}>{tr("terminal.ctrl")}</button>
      <button className={alt ? "selected" : ""} {...tapKey(() => toggleModifier("alt"))} aria-pressed={alt} title={tr("terminal.altAppliesNextKey")}>{tr("terminal.alt")}</button>
      <button {...tapKey(() => pressSpecial("Tab"))}>{tr("terminal.tab")}</button>
      <button {...tapKey(() => pressSpecial("ArrowLeft"))} aria-label={tr("terminal.leftArrow")} title={tr("terminal.leftArrow")}>←</button>
      <button {...tapKey(() => pressSpecial("ArrowUp"))} aria-label={tr("common.upArrow")} title={tr("common.upArrow")}>↑</button>
      <button {...tapKey(() => pressSpecial("ArrowDown"))} aria-label={tr("common.downArrow")} title={tr("common.downArrow")}>↓</button>
      <button {...tapKey(() => pressSpecial("ArrowRight"))} aria-label={tr("terminal.rightArrow")} title={tr("terminal.rightArrow")}>→</button>
      <button className="enter-key" {...tapKey(() => pressSpecial("Enter"))}>{tr("common.enterTranslatedKeyName")}</button>
    </div>
  );
}
