// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { tr } from "../i18n.js";
import { openAdminSection } from "../shell/settings-sections.jsx";
import { Button } from "../ui/button.jsx";
import { Card } from "../ui/card.jsx";
import { setPluginUpdateCount } from "./update-store.js";

// Administration > Update: plugin versions waiting. They are installed from the Plugins section, where permissions are shown.
export function PluginUpdatesCard({ api }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let isCurrent = true;
    api("/api/plugins/updates").then((next) => { if (isCurrent && next?.updates) { setData(next); setPluginUpdateCount(next.updates.length); } }, () => {});
    return () => { isCurrent = false; };
  }, [api]);
  if (!data) return null;
  const { updates, automatic, error } = data;
  return <Card className="nyadm-card" data-testid="plugin-updates" title={tr("common.plugins")}
    description={updates.length ? tr("plugins.updatesSummary", updates.length) : error ? tr("admin.lastCheckFailed", error) : automatic ? tr("admin.pluginsUpToDateAutomatic") : tr("admin.pluginsUpToDate")}
    actions={<Button onClick={() => openAdminSection("modules")}>{tr("admin.openPlugins")}</Button>}>
    {updates.length > 0 && updates.map((update) => <div key={update.id} className="nyupd-row">
      <div><strong>{tr(update.name)}</strong><small>{tr("admin.pluginVersionChange", update.version, update.latest)}{update.newPermissions.length > 0 && ` · ${tr("admin.pluginAsksNewPermissions")}`}</small></div>
    </div>)}
  </Card>;
}
