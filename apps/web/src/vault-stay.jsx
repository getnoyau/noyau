// SPDX-License-Identifier: AGPL-3.0-only
// How long a vault stays open: the same controls in the unlock window and in the vault's settings.
import React, { useState } from "react";
import { tr } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";
import { Segmented } from "./ui/segmented.jsx";
import { Switch } from "./ui/switch.jsx";

export function VaultChoice({ text, checked, onChange }) {
  return <div className="vault-choice"><span>{text}</span><Switch checked={checked} onChange={onChange} label={text} /></div>;
}

export function StayField({ value, onChange }) {
  const options = [
    { value: "15m", label: tr("vault.stay15m") },
    { value: "8h", label: tr("vault.stay8h") },
    { value: "restart", label: tr("vault.stayRestart") },
  ];
  const risk = { "15m": tr("vault.stayRisk15m"), "8h": tr("vault.stayRisk8h"), restart: tr("vault.stayRiskRestart") };
  return <fieldset className="vault-stay">
    <legend>{tr("vault.staysOpen")}</legend>
    <Segmented options={options} value={value} onChange={onChange} label={tr("vault.staysOpen")} />
    <p>{risk[value]}</p>
  </fieldset>;
}

export function VaultStayDialog({ status, call, onSaved, onClose }) {
  const [stay, setStay] = useState(status.stay || "15m");
  const [isApart, setIsApart] = useState(Boolean(status.isApart));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await call("/stay", { method: "POST", body: JSON.stringify({ stay, isApart }) });
      await onSaved();
      onClose();
    } catch (failure) { setError(failure.message); setBusy(false); }
  };
  return <Modal title={tr("vault.howLongOpen")} size="sm" as="form" onSubmit={save} onClose={onClose} dismissible={!busy} bodyClassName="vault-stay-body" actions={[{ label: tr("common.cancel"), onClick: onClose, disabled: busy }, { label: tr("common.save"), type: "submit", variant: "primary", disabled: busy }]}>
    <StayField value={stay} onChange={setStay} />
    <VaultChoice text={tr("vault.keepApart")} checked={isApart} onChange={setIsApart} />
    {error && <div className="vault-error" role="alert">{error}</div>}
  </Modal>;
}
