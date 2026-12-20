// SPDX-License-Identifier: AGPL-3.0-only
import React, { useRef } from "react";
import { tr } from "../i18n.js";
import { Button } from "./button.jsx";
import "./primitives.css";

// The one file picker: a button and the chosen file name, in place of the browser's native control.
export function FilePick({ accept, file = null, current = "", onFile, label, id, className = "" }) {
  const input = useRef(null);
  return (
    <span className={`nyp nyp-filepick ${className}`.trim()}>
      <Button size="sm" id={id} onClick={() => input.current?.click()}>{file || current ? tr("filepick.replace") : label || tr("filepick.choose")}</Button>
      <span className="nyp-filepick-name">{file ? file.name : current || tr("filepick.none")}</span>
      <input ref={input} type="file" accept={accept} hidden onChange={(event) => { onFile(event.target.files[0] || null); event.target.value = ""; }} />
    </span>
  );
}
