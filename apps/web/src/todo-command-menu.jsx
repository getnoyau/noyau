// SPDX-License-Identifier: AGPL-3.0-only
import React, { useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { useDismiss } from "./use-dismiss.js";

// phoneActions: shown only on phones (CSS), where those buttons leave the board and subfolder rows.
export function TodoCommandMenu({ sort, tools, folderActions, phoneActions = null }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const close = () => { if (ref.current) ref.current.open = false; setOpen(false); };
  useDismiss(open, close, ref);
  return <details ref={ref} className="todo-command-more" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary><AppIcon name="settings" size={16}/><span className="todo-command-label">{tr("common.options")}</span></summary>
    <div className="todo-command-panel">
      {phoneActions && <div className="todo-command-phone" onClick={(event) => { if (event.target.closest("button")) close(); }}>{phoneActions}</div>}
      {sort}<div className="todo-command-tools">{tools}</div>{folderActions && <div className="todo-folder-actions">{folderActions}</div>}
    </div>
  </details>;
}
