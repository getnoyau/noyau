// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "../app-icon.jsx";

// Icons specific to thread organization (2 px stroke, same 24 grid as AppIcon).
const PATHS = {
  pin: <path d="M9 4h6l-1 5 3 3v2H7v-2l3-3zM12 14v6" />,
  unpin: <><path d="M9 4h6l-1 5 3 3v2H7v-2l3-3zM12 14v6" /><path d="M4 4l16 16" /></>,
  settle: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  unsettle: <path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4" />,
  snooze: <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />,
  wake: <><circle cx="12" cy="12" r="4" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" /></>,
  clock: <><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2.5" /></>,
  auto: <><path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3" /><path d="M18 3v4h-4M6 21v-4h4" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  blank: null,
  manager: <><circle cx="12" cy="5.5" r="3" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /><path d="M12 8.5V12M5.5 16v-1.5A2.5 2.5 0 0 1 8 12h8a2.5 2.5 0 0 1 2.5 2.5V16" /></>,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
  chip: <><rect x="3" y="7" width="18" height="10" rx="5" /><path d="M8 12h8" /></>,
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  id: <><path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16" /></>,
};

export function ThreadIcon({ name, size = 15 }) {
  if (!(name in PATHS)) return <AppIcon name={name} size={size} />;
  return <svg className="ny-thread-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{PATHS[name]}</svg>;
}
