// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { Modal } from "./ui/modal.jsx";
import { tr } from "./i18n.js";
import { toBase64, downloadBase64 } from "./vault-bytes.js";
import { BITWARDEN_SERVER, BITWARDEN_SERVER_KEY, bitwardenExport, bitwardenFileName, bitwardenImportUrl, bitwardenItem, normalizeBitwardenServer } from "./vault-bitwarden.js";

const storedServer = () => { try { return localStorage.getItem(BITWARDEN_SERVER_KEY) || ""; } catch { return ""; } };

// Bitwarden has no link that prefills an item: build its import file here, download it, open its import page.
// Values come one by one through the reveal route, which logs each as "bitwarden"; nothing goes to a third party.
export function BitwardenExportSheet({ entries, name, call, onClose }) {
  const [server, setServer] = useState(storedServer);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(null);
  const fileName = bitwardenFileName(name);
  const importUrl = bitwardenImportUrl(server);
  const saveServer = () => {
    const value = server.trim() ? normalizeBitwardenServer(server) : "";
    setServer(value);
    try { if (value && value !== BITWARDEN_SERVER) localStorage.setItem(BITWARDEN_SERVER_KEY, value); else localStorage.removeItem(BITWARDEN_SERVER_KEY); } catch {}
  };
  const run = async () => {
    setBusy(true); setError("");
    try {
      const items = [];
      for (const entry of entries) {
        const values = {};
        for (const secret of entry.secrets.filter((item) => item.filled)) {
          values[secret.name] = (await call(`/entries/${entry.id}/reveal`, { method: "POST", body: JSON.stringify({ name: secret.name, action: "bitwarden" }) })).value;
        }
        items.push(bitwardenItem(entry, values));
      }
      downloadBase64(fileName, "application/json", toBase64(new TextEncoder().encode(JSON.stringify(bitwardenExport(items), null, 2))));
      setDone({ items: items.length, files: entries.reduce((sum, entry) => sum + (entry.files?.length || 0), 0) });
      window.open(importUrl, "_blank", "noopener,noreferrer");
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  return <Modal onClose={onClose} size="sm" phone="sheet" className="vault-bw" bodyClassName="vault-bw-body" dismissible={!busy}
    title={entries.length === 1 ? tr("vault.bitwardenTitleOne", entries[0].service) : tr("vault.bitwardenTitleAll", entries.length)}
    description={tr("vault.bitwardenIntro")}
    actions={[
      { key: "close", label: done ? tr("common.close") : tr("common.cancel"), dismiss: true, disabled: busy },
      { key: "run", label: busy ? tr("vault.exporting") : done ? tr("vault.bitwardenAgain") : tr("vault.bitwardenRun"), variant: "primary", busy, disabled: busy || !entries.length, onClick: run },
    ]}>
    <div className="vault-transfer-warning" role="note">{tr("vault.bitwardenWarning")}</div>
    <ol className="vault-bw-steps">
      <li>{tr("vault.bitwardenStepFormat")}</li>
      <li>{tr("vault.bitwardenStepFile", fileName)}</li>
      <li>{tr("vault.bitwardenStepImport")}</li>
    </ol>
    {done && <div className="vault-bw-done" role="status">
      <span>{[tr("vault.bitwardenDone", done.items), done.files ? tr("vault.bitwardenFilesLeftOut", done.files) : ""].filter(Boolean).join(" ")}</span>
      <a className="ny-btn ny-btn--secondary" href={importUrl} target="_blank" rel="noreferrer noopener">{tr("vault.bitwardenOpen")}</a>
    </div>}
    {error && <div className="vault-error">{error}</div>}
    <label className="vault-bw-server">{tr("vault.bitwardenServer")}
      <input type="url" inputMode="url" value={server} placeholder={BITWARDEN_SERVER} onChange={(event) => setServer(event.target.value)} onBlur={saveServer} autoComplete="off" data-bwignore="true" data-1p-ignore="true" data-lpignore="true" />
      <small>{tr("vault.bitwardenServerHint")}</small>
    </label>
  </Modal>;
}
