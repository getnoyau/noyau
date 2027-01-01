// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useMemo, useState } from "react";
import { useInboxSections } from "../notification-center.jsx";
import { waitingAsks } from "./sidebar-status-model.js";

let Loaded = null;
const loadStatus = () => import("./sidebar-status.jsx").then((module) => { Loaded = module.SidebarStatus; return Loaded; });

// The card and gauge load after the first paint, outside the initial bundle. Offline or on a stale build they are left out:
// `askedId` then stays empty, so the request keeps its row in "For you".
export function useSidebarStatus(api, sessions, activeId, onOpen) {
  const { needs } = useInboxSections(api);
  const asks = useMemo(() => waitingAsks(needs, sessions, activeId), [needs, sessions, activeId]);
  const [Status, setStatus] = useState(() => Loaded);
  useEffect(() => {
    if (Status) return undefined;
    let mounted = true;
    loadStatus().then((component) => { if (mounted) setStatus(() => component); }, () => {});
    return () => { mounted = false; };
  }, [Status]);
  return { askedId: Status ? asks[0]?.sessionId : undefined, status: Status && <Status api={api} asks={asks} onOpen={onOpen} />,
    // Calm sidebar: the card sits in "For you", the gauge stays at the bottom.
    askCard: Status && asks.length > 0 ? <Status part="ask" api={api} asks={asks} onOpen={onOpen} /> : null, gauge: Status && <Status part="gauge" api={api} asks={asks} /> };
}

export function PhoneMenuStatus({ api, sessions, activeId, onOpen }) {
  return useSidebarStatus(api, sessions, activeId, onOpen).status;
}
