// SPDX-License-Identifier: AGPL-3.0-only
import React, { useState } from "react";
import { tr, trKey } from "../i18n.js";
import { SettingSwitch } from "../shell/setting-switch.jsx";
import { AdminSkeleton } from "./admin-skeleton.jsx";

const ENDPOINT = "/api/system/agent-isolation";
const UNAVAILABLE = {
  platform: trKey("admin.ownIsolationLinuxOnly"),
  missing: trKey("admin.ownIsolationBubblewrapMissing"),
  "forced-off": trKey("admin.ownIsolationForcedOff"),
  "agent-user": trKey("admin.ownIsolationSeparateUser"),
};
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
  return <section className="panel nyadm-card own-isolation-card" aria-busy={!data && !error}>
    <header className="nyadm-head">
      <div><strong>{tr("admin.ownIsolation")}</strong><p>{tr("admin.ownIsolationHint")}</p></div>
      <div className="nyadm-actions">
        {/* Once on, it can always be turned off, even if the sandbox has gone missing since. */}
        <SettingSwitch checked={data?.enabled === true} disabled={!data || busy || (!data.available && !data.enabled)} onChange={toggle} label={tr("admin.ownIsolation")} />
      </div>
    </header>
    {(error || failure) && <p className="nyadm-error" role="alert">{error || failure}</p>}
    {!data && !error && <AdminSkeleton kind="rows" count={2} />}
    {data && <dl className="nyadm-facts own-isolation-facts">
      {!data.available && <div><dt>{tr("admin.unavailable")}</dt><dd>{tr(UNAVAILABLE[data.reason] || UNAVAILABLE.missing)}</dd></div>}
      <div><dt>{tr("admin.ownIsolationKept")}</dt><dd>{tr("admin.ownIsolationKeptList")}</dd></div>
      {data.available && <div><dt>{tr("admin.ownIsolationPush")}</dt><dd>{data.ssh.available ? tr("admin.ownIsolationPushOk", data.ssh.hosts.join(", ")) : tr(NO_PUSH[data.ssh.reason] || trKey("admin.ownIsolationPushFailed"))}</dd></div>}
      <div><dt>{tr("admin.ownIsolationLost")}</dt><dd>{tr("admin.ownIsolationLostList")}</dd></div>
      {data.available && blocked.length > 0 && <div><dt>{tr("admin.ownIsolationBlocked")}</dt><dd>{tr("admin.ownIsolationBlockedHint", blocked.join(", "))}</dd></div>}
      {data.isolatedAgents > 0 && <div><dt>{tr("admin.ownIsolationAgents")}</dt><dd>{data.isolatedAgents}</dd></div>}
    </dl>}
  </section>;
}
