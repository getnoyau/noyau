// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { LANGUAGE, tr } from "./i18n.js";
import { Button } from "./ui/button.jsx";
import { Field, TextInput } from "./ui/field.jsx";
import { Segmented } from "./ui/segmented.jsx";

// What has to be true before an agent starts, confirmed in one go. Nothing starts from here but the confirm button.
const pick = (text) => text?.[LANGUAGE] || text?.en || "";

// known: handles the project's own playbooks proved. given: what was confirmed for an earlier try.
export function AccessBefore({ service, known = {}, given, busy, onBack, onConfirm }) {
  const [isMissing, setMissing] = useState(false);
  const [accounts, setAccounts] = useState(() => Object.fromEntries(service.accounts.map(({ id }) => {
    const name = given ? given[id] : known[id] || "";
    return [id, { isNamed: Boolean(name), name: name || "" }];
  })));
  // Nothing preselected on a first try: a right is never taken silently.
  const [use, setUse] = useState(given?.use || "");
  const change = (id, next) => setAccounts((current) => ({ ...current, [id]: { ...current[id], ...next } }));
  const isComplete = (!service.choice || use) && Object.values(accounts).every(({ isNamed, name }) => !isNamed || name.trim());
  const confirm = () => onConfirm({ items: service.before.map((item) => item.id), accounts: Object.fromEntries(Object.entries(accounts).map(([id, { isNamed, name }]) => [id, isNamed ? name.trim() : ""])), ...(service.choice ? { use } : {}) });

  if (isMissing) return <div className="nykey-before" data-testid="access-before-missing">
    <strong>{tr("accessCreate.howTitle")}</strong>
    <ul>{service.before.map((item) => <li key={item.id}>
      <span>{pick(item.need)}</span>
      <small>{pick(item.how)}</small>
      <a href={item.url} target="_blank" rel="noreferrer"><AppIcon name="external" size={14} />{tr("accessCreate.officialPage")}</a>
    </li>)}</ul>
    <div className="nykey-actions"><Button variant="secondary" onClick={() => setMissing(false)}>{tr("common.back")}</Button></div>
  </div>;

  return <div className="nykey-before" data-testid="access-before">
    <strong>{tr("accessCreate.beforeTitle")}</strong>
    <ul>{service.before.map((item) => <li key={item.id}><span>{pick(item.need)}</span></li>)}</ul>
    {service.accounts.map(({ id, name }) => <div className="nykey-account" key={id} data-testid={`access-account-${id}`}>
      <span>{tr("accessCreate.account", name)}</span>
      <Segmented size="sm" label={tr("accessCreate.account", name)} value={accounts[id].isNamed ? "named" : "signed"} onChange={(value) => change(id, { isNamed: value === "named" })}
        options={[{ value: "signed", label: tr("accessCreate.accountSigned") }, { value: "named", label: tr("accessCreate.accountNamed") }]} />
      {accounts[id].isNamed && <Field label={tr("accessCreate.accountName", name)}><TextInput value={accounts[id].name} maxLength={80} autoComplete="off" spellCheck={false} onChange={(event) => change(id, { name: event.target.value })} /></Field>}
    </div>)}
    {service.choice && <fieldset className="nykey-choice" data-testid="access-choice">
      <legend>{pick(service.choice.ask)}</legend>
      {service.choice.options.map((option) => <label key={option.id}>
        <input type="radio" name={`access-use-${service.id}`} checked={use === option.id} onChange={() => setUse(option.id)} />
        <span><strong>{pick(option.label)}</strong><small>{pick(option.how)}</small></span>
      </label>)}
    </fieldset>}
    <div className="nykey-actions">
      <Button variant="ghost" onClick={onBack}>{tr("common.back")}</Button>
      <Button variant="secondary" onClick={() => setMissing(true)}>{tr("accessCreate.missOne")}</Button>
      <Button variant="primary" busy={busy} disabled={!isComplete} onClick={confirm}>{tr("accessCreate.haveAll")}</Button>
    </div>
  </div>;
}
