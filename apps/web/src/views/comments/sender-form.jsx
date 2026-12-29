// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { tr } from "../../i18n.js";
import { Banner } from "../../ui/banner.jsx";
import { Button } from "../../ui/button.jsx";
import { Field, TextInput } from "../../ui/field.jsx";
import { useStillOpen } from "../../ui/refused-saves.jsx";

const fieldsOf = (networkId, label) => (networkId === "youtube" ? [
  { name: "accessToken", label: tr("comments.accessToken"), isSecret: true },
  { name: "refreshToken", label: tr("comments.refreshToken"), isSecret: true },
  { name: "clientId", label: tr("comments.clientId") },
  { name: "clientSecret", label: tr("comments.clientSecret"), isSecret: true },
] : [
  { name: "accessToken", label: tr("comments.accessToken"), isSecret: true },
  { name: "handle", label: tr("comments.accountOn", label) },
  { name: "accountId", label: tr("comments.accountIdOptional") },
]);

// Keys of a network's reply API. onSave answers whether the server accepted them; its second argument takes the reason of a refusal,
// and answers whether this form is still there to show it, beside what was typed.
export function SenderForm({ networkId, label, onSave, onClose }) {
  const fields = fieldsOf(networkId, label);
  const [values, setValues] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const stillOpen = useStillOpen();
  const showError = (reason) => { if (stillOpen.current) setError(reason); return stillOpen.current; };
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (await onSave(Object.fromEntries(fields.map(({ name }) => [name, values[name] || ""])), showError)) onClose(true);
    } finally { setBusy(false); }
  };
  return <form className="cmt-form" onSubmit={submit}>
    {fields.map(({ name, label: text, isSecret }) => <Field key={name} label={text}>
      <TextInput type={isSecret ? "password" : "text"} autoComplete="off" value={values[name] || ""} onChange={(event) => setValues((before) => ({ ...before, [name]: event.target.value }))} />
    </Field>)}
    {error && <Banner tone="error">{error}</Banner>}
    <div className="cmt-actions"><Button type="submit" variant="primary" busy={busy}>{tr("comments.saveConnection")}</Button><Button variant="ghost" onClick={() => onClose(false)}>{tr("common.cancel")}</Button></div>
  </form>;
}
