// SPDX-License-Identifier: AGPL-3.0-only
// A project's own Google Chrome: shown in the project's settings and on its Comments page. The computer owner only.
import React, { useCallback, useEffect, useState } from "react";
import { tr, trKey } from "../../i18n.js";
import { Banner } from "../../ui/banner.jsx";
import { Button } from "../../ui/button.jsx";
import { Card } from "../../ui/card.jsx";
import { Chip } from "../../ui/chip.jsx";
import { SettingsRow } from "../../ui/settings-row.jsx";
import { Switch } from "../../ui/switch.jsx";
import "./project-browser.css";

const STATES = {
  connected: ["success", trKey("projectBrowser.connected")],
  otherAccount: ["warning", trKey("projectBrowser.otherAccount")],
  signedOut: ["warning", trKey("projectBrowser.signedOut")],
  unknown: ["neutral", trKey("projectBrowser.unchecked")],
};

export function ProjectBrowser({ api, projectId, version = "" }) {
  const path = `/api/projects/${encodeURIComponent(projectId)}/browser`;
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  // Anyone but the computer owner is refused: the section is simply not theirs to see.
  const read = useCallback(() => api(path).then(setView).catch(() => {}), [api, path]);
  useEffect(() => { void read(); }, [read, version]);

  async function send(name, url, body = {}, method = "POST") {
    setBusy(name);
    setError("");
    try { setView(await api(url, { method, body: JSON.stringify(body) })); } catch (failure) { setError(failure.message); } finally { setBusy(""); }
  }

  if (!view || (!view.available && !view.created)) return null;
  const button = (name, label, url, body, variant) => <Button type="button" size="sm" variant={variant} busy={busy === name} disabled={Boolean(busy)} onClick={() => send(name, url, body)} data-testid={`project-browser-${name}`}>{label}</Button>;
  const action = view.created ? button("open", tr("common.open"), `${path}/open`) : button("create", tr("projectBrowser.create"), path, {}, "primary");
  return <Card className="project-browser" data-testid="project-browser" aria-label={tr("projectBrowser.title")} title={tr("projectBrowser.title")} description={tr(view.created ? "projectBrowser.ready" : "projectBrowser.help")} actions={action}>
    {view.created && view.networks.map((network) => {
      const [tone, label] = STATES[network.state];
      return <SettingsRow key={network.id} label={network.label} hint={[network.account, network.state === "otherAccount" && network.seen ? tr("projectBrowser.seen", network.seen) : ""].filter(Boolean).join(" · ")}>
        <Chip tone={tone}>{tr(label)}</Chip>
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
