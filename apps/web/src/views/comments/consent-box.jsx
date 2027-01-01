// SPDX-License-Identifier: AGPL-3.0-only
import React, { useId } from "react";
import { CONSENT_MODES } from "../../../../../packages/shared/comment-networks.js";
import { tr } from "../../i18n.js";
import { Banner } from "../../ui/banner.jsx";
import { Checkbox } from "../../ui/checkbox.jsx";
import { BROWSER_AUTO_RISK, BROWSER_PREPARED_RISK, OWN_COMPUTER_RISK } from "./comment-texts.js";

export const consentKind = (mode) => (CONSENT_MODES.includes(mode) ? mode : null);
export const ownConsentKind = (mode) => (mode === "browserAuto" ? "ownComputer" : "own");

export const consentTexts = (kind, network) => ({
  auto: { tone: "info", title: tr("comments.autoConsentTitle"), body: tr("comments.autoConsentBody"), check: tr("comments.autoConsentCheck") },
  browser: { tone: "warning", title: tr("comments.browserRiskTitle"), body: BROWSER_PREPARED_RISK[network.id], check: tr("comments.confirmBrowserRisk") },
  browserAuto: { tone: "warning", title: tr("comments.browserAutoRiskTitle"), body: BROWSER_AUTO_RISK[network.id], check: tr("comments.confirmRisk") },
  own: { check: tr("comments.ownConsentCheck", network.label) },
  ownComputer: { tone: "warning", title: tr("comments.browserAutoRiskTitle"), body: OWN_COMPUTER_RISK[network.id], check: tr("comments.ownComputerConsentCheck", network.label) },
})[kind];

// What an automatic mode does, and the box a person ticks to allow it. The same words in the playbook and over a plugin.
export function ConsentBox({ network, kind, asks, checked, onCheck, error = "" }) {
  const id = useId();
  const { tone, title, body, check } = consentTexts(kind, network);
  return <>
    {body && <Banner tone={tone} title={title}>{body}</Banner>}
    {asks && <div className="cmt-consent">
      <Checkbox id={id} label={check} checked={checked} onChange={(event) => onCheck(event.target.checked)} />
      <label htmlFor={id}>{check}</label>
    </div>}
    {error && <p className="cmt-error" role="alert">{error}</p>}
  </>;
}
