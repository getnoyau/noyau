// SPDX-License-Identifier: AGPL-3.0-only
import React, { useRef, useState } from "react";
import { tr } from "../../i18n.js";
import { Modal } from "../../ui/modal.jsx";

const COPY_FEEDBACK_MS = 2_000;

// Agents wrap URLs across multiple lines: stitch continuation lines while the previous row was full and the next looks URL-safe.
export function extractLinks(rows, width) {
  const safe = /^[A-Za-z0-9%&=_\-.~:/?#[\]@!$'()*+,;]+$/;
  const links = [];
  for (let index = 0; index < rows.length; index += 1) {
    const matches = rows[index].matchAll(/https?:\/\/[^\s"'<>)\]]+/g);
    for (const match of matches) {
      let url = match[0].replace(/[.,;:)]+$/, "");
      let cursor = index;
      while (cursor + 1 < rows.length) {
        const filled = rows[cursor].replace(/\s+$/, "").length >= width - 4;
        const next = rows[cursor + 1].trim();
        if (!filled || next.length < 3 || !safe.test(next)) break;
        url += next;
        cursor += 1;
      }
      links.push(url.replace(/[.,;:)]+$/, ""));
    }
  }
  return [...new Set(links)];
}

export function TerminalSnapshotModal({ snapshot, onClose, onCopyText }) {
  const snapshotRef = useRef(null);
  const [copiedLink, setCopiedLink] = useState(null);

  return (
    <Modal
      onClose={onClose}
      size="lg"
      phone="full"
      className="terminal-snapshot"
      title={tr("terminal.screenTextCurlyApostrophe")}
      actions={[
        { key: "close", label: tr("common.close"), onClick: onClose },
        { key: "select", label: tr("common.selectAll"), onClick: () => { snapshotRef.current?.focus(); snapshotRef.current?.select(); } },
        { key: "copy", label: tr("terminal.copyAll"), variant: "primary", onClick: () => onCopyText(snapshot.text) },
      ]}
    >
      {snapshot.links?.length > 0 && (
        <div className="snapshot-links">
          {snapshot.links.map((link) => (
            <div className="snapshot-link" key={link}>
              <span title={link}>{link}</span>
              <button
                className={`ghost ${copiedLink === link ? "copied" : ""}`}
                onClick={() => {
                  onCopyText(link);
                  setCopiedLink(link);
                  setTimeout(() => setCopiedLink(null), COPY_FEEDBACK_MS);
                }}
              >
                {copiedLink === link ? tr("common.copied2") : tr("common.copy")}
              </button>
              <a className="ghost" href={link} target="_blank" rel="noreferrer">{tr("common.open")}</a>
            </div>
          ))}
        </div>
      )}
      <textarea className="snapshot-text" ref={snapshotRef} value={snapshot.text} readOnly spellCheck="false" />
    </Modal>
  );
}
