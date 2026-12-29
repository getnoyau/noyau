// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useRef, useState } from "react";
import { tr } from "../../i18n.js";
import { MenuSelect } from "../../shell/menu-select.jsx";
import { Button } from "../../ui/button.jsx";
import { Field, TextInput } from "../../ui/field.jsx";

const OTHER_ACCOUNT = "__other__";
const SOURCE_LABEL = {
  api: tr("comments.accountSourceApi"),
  social: tr("comments.accountSourceSocial"),
  folder: tr("comments.accountSourceFolder"),
  saved: tr("comments.accountSourceSaved"),
  chrome: tr("comments.accountSourceChrome"),
};

const cleanHandle = (networkId, value) => {
  const text = String(value || "").trim().replace(/^@/, "");
  return networkId === "reddit" ? text.replace(/^\/?u\//i, "") : text;
};
export const sameHandle = (networkId, a, b) => cleanHandle(networkId, a).toLowerCase() === cleanHandle(networkId, b).toLowerCase();
export const shownHandle = (networkId, value) => {
  const handle = cleanHandle(networkId, value);
  if (networkId === "reddit") return `u/${handle}`;
  return handle.includes("/") ? handle : `@${handle}`;
};

function knownAccounts(network, sender, candidates) {
  const known = [];
  const add = (value, source, name = "") => {
    const handle = cleanHandle(network.id, value);
    if (handle && !known.some((item) => sameHandle(network.id, item.handle, handle))) known.push({ handle, source, name });
  };
  if (sender?.connected) add(sender.handle, "api", sender.handle === sender.accountId ? sender.title : "");
  for (const item of candidates) add(item.handle, item.source);
  // A saved account that is no longer found anywhere stays shown and selected.
  if (network.handle && !known.some((item) => sameHandle(network.id, item.handle, network.handle))) known.unshift({ handle: cleanHandle(network.id, network.handle), source: "saved" });
  return known;
}

// The account comments are sent from. wanted: the one a plugin's page asked for, used only when Noyau knows it too.
export function useAccountChoice(network, sender, candidates, onChange, wanted = "") {
  const known = useMemo(() => knownAccounts(network, sender, candidates), [network, sender, candidates]);
  const first = () => {
    const asked = wanted || network.handle;
    if (asked) return known.find((item) => sameHandle(network.id, item.handle, asked))?.handle || OTHER_ACCOUNT;
    if (known.length === 1) return known[0].handle;
    return known.length ? "" : OTHER_ACCOUNT;
  };
  const [choice, setChoice] = useState(first);
  const [typed, setTyped] = useState("");
  const isTouched = useRef(false);
  // The list can arrive after the form: it is taken into account until the person has chosen.
  useEffect(() => { if (!isTouched.current) setChoice(first()); }, [known]); // eslint-disable-line react-hooks/exhaustive-deps -- only a new list changes the first choice
  const change = (apply) => { isTouched.current = true; apply(); onChange(); };
  return {
    known, choice, typed, isOther: choice === OTHER_ACCOUNT,
    handle: choice === OTHER_ACCOUNT ? typed.trim() : choice,
    pick: (value) => change(() => setChoice(value)),
    type: (value) => change(() => setTyped(value)),
  };
}

// onConnect: reads the account in Chrome. Without a known account that is the way in; a typed name comes second and proves nothing.
export function AccountField({ network, account, error = "", onConnect = null, socialAction = null }) {
  const [isTyping, setIsTyping] = useState(false);
  const { known, choice, typed, isOther, pick, type } = account;
  const label = tr("comments.accountOn", network.label);
  const input = <TextInput value={typed} autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(event) => type(event.target.value)} />;
  if (!known.length && onConnect) {
    return <div className="cmt-account-empty" data-testid={`cmt-account-empty-${network.id}`}>
      <p className="cmt-why">{tr("comments.connectNetworkHelp")}</p>
      <div className="cmt-actions">
        <Button size="sm" onClick={onConnect}>{tr("comments.connectNetwork", network.label)}</Button>
        {socialAction}
        {!isTyping && !error && <Button size="sm" variant="ghost" onClick={() => setIsTyping(true)}>{tr("comments.typeNameInstead")}</Button>}
      </div>
      {(isTyping || error) && <Field label={label} hint={tr("comments.typedNotChecked")} error={error}>{input}</Field>}
    </div>;
  }
  if (!known.length) return <Field label={label} hint={tr("comments.accountHint")} error={error}>{input}</Field>;
  const options = [
    ...(choice === "" ? [{ value: "", label: tr("comments.chooseAccount") }] : []),
    ...known.map(({ handle, source, name }) => ({ value: handle, label: `${shownHandle(network.id, handle)}${name ? ` (${name})` : ""} · ${SOURCE_LABEL[source] || source}` })),
    { value: OTHER_ACCOUNT, label: tr("comments.otherAccount") },
  ];
  const isUnverified = known.find((item) => item.handle === choice)?.source === "folder";
  return <>
    <Field label={label} hint={tr(isUnverified ? "comments.accountFoundUnverifiedHint" : "comments.accountHint")} error={isOther ? "" : error}>
      <MenuSelect className="cmt-account-select" listClassName="cmt-account-list" label={label} value={choice} options={options} onChange={pick} />
    </Field>
    {isOther && <Field label={tr("comments.otherAccount")} hint={tr("comments.accountHint")} error={error}>{input}</Field>}
  </>;
}
