// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { lazyPart } from "../lazy-component.jsx";
import { REMOTE_CONTROL_EVENT } from "./open.js";

const RemoteControlDialog = lazyPart(() => import("./remote-control-dialog.jsx"));

export function RemoteControlHost({ api }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(REMOTE_CONTROL_EVENT, show);
    return () => window.removeEventListener(REMOTE_CONTROL_EVENT, show);
  }, []);
  return open ? <React.Suspense fallback={null}><RemoteControlDialog api={api} onClose={() => setOpen(false)} /></React.Suspense> : null;
}
