// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { Card } from "../ui/card.jsx";
import { Switch } from "../ui/switch.jsx";
import { tr, trKey } from "../i18n.js";
import { Copy } from "../exposure-panel.jsx";
import { AdminSkeleton } from "./admin-skeleton.jsx";

const ENDPOINT = "/api/system/agent-isolation";
const UNAVAILABLE = {
  platform: trKey("admin.ownIsolationNotOnMac"),
  missing: trKey("admin.ownIsolationBubblewrapMissing"),
  "forced-off": trKey("admin.ownIsolationForcedOff"),
  "agent-user": trKey("admin.ownIsolationSeparateUser"),
};
const INSTALL_COMMAND = "sudo apt install bubblewrap";
const NO_PUSH = {
  "no-key": trKey("admin.ownIsolationNoKey"),
  "no-host": trKey("admin.ownIsolationNoHost"),
};

// The administrators' own agents in the members' sandbox: opt-in, and what stops working is said next to the switch.
export function OwnAgentIsolationCard({ api, useJson }) {
  const { data, error, reload } = useJson(api, ENDPOINT);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const toggle = async (enabled) => {
    setBusy(true); setFailure("");
    try {
      await api(ENDPOINT, { method: "PUT", body: JSON.stringify({ enabled }) });
      await reload();
    } catch (reason) { setFailure(reason.message || tr("common.actionFailed")); } finally { setBusy(false); }
  };
  const blocked = (data?.blockedProjects || []).filter((project) => project.isolation !== "off").map((project) => project.name);
  const choices = (isolation) => (data?.projectChoices || []).filter((project) => project.isolation === isolation).map((project) => project.name);
  // Once on, it can always be turned off, even if the sandbox has gone missing since.
  return <Card className="nyadm-card own-isolation-card" aria-busy={!data && !error} title={tr("admin.ownIsolation")} description={tr("admin.ownIsolationHint")}
    actions={<Switch checked={data?.enabled === true} disabled={!data || busy || (!data.available && !data.enabled)} onChange={toggle} label={tr("admin.ownIsolation")} />}>
    {(error || failure) && <p className="nyadm-error" role="alert">{error || failure}</p>}
    {!data && !error && <AdminSkeleton kind="rows" count={2} />}
    {data && <dl className="nyadm-facts own-isolation-facts">
      {!data.available && <div><dt>{tr("admin.unavailable")}</dt><dd>{tr(UNAVAILABLE[data.reason] || UNAVAILABLE.missing)}</dd></div>}
      {!data.available && data.enabled && <div><dt>{tr("admin.agentsBlocked")}</dt><dd>{tr("admin.ownIsolationWillNotStart")}</dd></div>}
      {data.available && <div><dt>{tr("admin.ownIsolationKept")}</dt><dd>{tr("admin.ownIsolationKeptList")}</dd></div>}
      {data.available && <div><dt>{tr("admin.ownIsolationPush")}</dt><dd>{data.ssh.available ? tr("admin.ownIsolationPushOk", data.ssh.hosts.join(", ")) : tr(NO_PUSH[data.ssh.reason] || trKey("admin.ownIsolationPushFailed"))}</dd></div>}
      {data.available && <div><dt>{tr("admin.ownIsolationLost")}</dt><dd>{tr("admin.ownIsolationLostList")}</dd></div>}
      {choices("on").length > 0 && <div><dt>{tr("admin.ownIsolationAlways")}</dt><dd>{choices("on").join(", ")}</dd></div>}
      {choices("off").length > 0 && <div><dt>{tr("admin.ownIsolationNever")}</dt><dd>{choices("off").join(", ")}</dd></div>}
      {data.available && blocked.length > 0 && <div><dt>{tr("admin.ownIsolationBlocked")}</dt><dd>{tr("admin.ownIsolationBlockedHint", blocked.join(", "))}</dd></div>}
      {data.isolatedAgents > 0 && <div><dt>{tr("admin.ownIsolationAgents")}</dt><dd>{data.isolatedAgents}</dd></div>}
    </dl>}
    {data?.reason === "missing" && <div className="nyadm-backup-command">
      <small>{tr("admin.installDebianUbuntuThenRestart")}</small>
      <Copy block>{INSTALL_COMMAND}</Copy>
    </div>}
  </Card>;
}
