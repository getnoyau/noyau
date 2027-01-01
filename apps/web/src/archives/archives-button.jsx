// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from "react";
import { AppIcon } from "../app-icon.jsx";
import { api } from "../app/api.js";
import { lazyComponent } from "../lazy-component.jsx";
import { tr } from "../i18n.js";

const REFRESH_MS = 60_000;

export const ArchivedAgents = lazyComponent(() => import("./archived-agents.jsx"), "ArchivedAgents");

// One line that opens the window of the archived agents, where the calm sidebar's menu is not there.
export function ArchivesButton({ projects, onOpen }) {
  const [count, setCount] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const load = useCallback(() => api("/api/agents/archives").then((result) => setCount(result.archives?.length || 0), () => {}), []);
  useEffect(() => {
    load();
    window.addEventListener("noyau:archives", load);
    const timer = setInterval(load, REFRESH_MS);
    return () => { window.removeEventListener("noyau:archives", load); clearInterval(timer); };
  }, [load]);
  return <>
    <button type="button" className="agent-archives" aria-haspopup="dialog" onClick={() => setIsOpen(true)}>
      <AppIcon name="archive" size={15} /><span>{tr("app.archivedAgents")}</span>{count > 0 && <small>{count}</small>}<AppIcon name="chevron" size={14} />
    </button>
    {isOpen && <ArchivedAgents projects={projects} onOpen={onOpen} onClose={() => setIsOpen(false)} />}
  </>;
}
