// SPDX-License-Identifier: AGPL-3.0-only
// A project's own Google Chrome: a tab of the project page, also shown in the project's settings and on its Comments page. The computer owner only.
import React, { useCallback, useEffect, useState } from "react";
import { tr, trKey } from "../../i18n.js";
import { openComputerSetup } from "../../screen-control/setup-store.js";
import { commandIn, unavailableKey } from "../../screen-control/setup-steps.js";
import { missingText } from "../../screen-control/missing-text.js";
import { Banner } from "../../ui/banner.jsx";
import { Button } from "../../ui/button.jsx";
import { Card } from "../../ui/card.jsx";
import { Chip } from "../../ui/chip.jsx";
import { SettingsRow } from "../../ui/settings-row.jsx";
import { Skeleton } from "../../ui/skeleton.jsx";
import { Switch } from "../../ui/switch.jsx";
import "./project-browser.css";

const STATES = {
  connected: ["success", trKey("projectBrowser.connected")],
  otherAccount: ["warning", trKey("projectBrowser.otherAccount")],
  signedOut: ["warning", trKey("projectBrowser.signedOut")],
  unknown: ["neutral", trKey("projectBrowser.unchecked")],
};

function whyMissing(missing) {
  if (missing.code === "chromeAbsent") return tr("projectBrowser.noChrome");
  if (missing.code === "chromeUnsupported") return tr("projectBrowser.unsupported");
  return missing.code === "screenUnavailable" ? tr(unavailableKey(missing.reason), commandIn(missing.message)) : missingText(missing);
}

// isPage: it is all the tab shows, so it says what it waits for and what went wrong. Elsewhere it only appears once it has something to say.
export function ProjectBrowser({ api, projectId, version = "", isPage = false }) {
  const path = `/api/projects/${encodeURIComponent(projectId)}/browser`;
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  // Anyone but the computer owner is refused: the section is simply not theirs to see.
  const read = useCallback(() => api(path).then(setView).catch((failure) => { if (isPage) setError(failure.message); }), [api, path, isPage]);
  useEffect(() => { void read(); }, [read, version]);

  async function send(name, url, body = {}, method = "POST") {
    setBusy(name);
    setError("");
    try { setView(await api(url, { method, body: JSON.stringify(body) })); } catch (failure) { setError(failure.message); } finally { setBusy(""); }
  }

  if (!view) return !isPage ? null : error ? <Banner tone="error">{error}</Banner> : <Skeleton count={4} />;
  // Elsewhere the page around already speaks of computer control being off.
  const missing = view.missing && (isPage || !view.available) ? view.missing : null;
  const isBlocked = view.created ? /^chrome/.test(view.missing?.code || "") : !view.available;
  const button = (name, label, url, body, variant) => <Button type="button" size="sm" variant={variant} busy={busy === name} disabled={Boolean(busy) || isBlocked} onClick={() => send(name, url, body)} data-testid={`project-browser-${name}`}>{label}</Button>;
  const action = view.created ? button("open", tr("common.open"), `${path}/open`) : button("create", tr("projectBrowser.create"), path, {}, "primary");
  return <Card className="project-browser" data-testid="project-browser" aria-label={tr("projectBrowser.title")} title={tr("projectBrowser.title")} description={tr(view.created ? "projectBrowser.ready" : "projectBrowser.help")} actions={action}>
    {missing && <div className="project-browser-missing" data-testid="project-browser-missing">
      <p>{whyMissing(missing)}</p>
      {missing.action === "computer" && <Button type="button" size="sm" onClick={openComputerSetup}>{tr("computerSetup.title")}</Button>}
    </div>}
    {view.created && view.networks.map((network) => {
      const [tone, label] = STATES[network.state];
      return <SettingsRow key={network.id} label={network.label} hint={[network.account, network.state === "otherAccount" && network.seen ? tr("projectBrowser.seen", network.seen) : ""].filter(Boolean).join(" · ")}>
        {network.account && <Chip tone={tone}>{tr(label)}</Chip>}
        {button(network.id, tr("projectBrowser.signIn"), `${path}/open`, { network: network.id })}
      </SettingsRow>;
    })}
    {view.created && <SettingsRow label={tr("projectBrowser.allPages")} hint={tr("projectBrowser.allPagesHelp")}>
      <Switch checked={view.allPages} disabled={Boolean(busy)} label={tr("projectBrowser.allPages")} onChange={(allPages) => send("allPages", path, { allPages }, "PUT")} />
    </SettingsRow>}
    {view.created && <p className="project-browser-note">{tr("projectBrowser.note")}</p>}
    {error && <Banner tone="error" className="project-browser-error">{error}</Banner>}
  </Card>;
}
