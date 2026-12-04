// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { MobileApplicationSettings } from "../apps/web/src/mobile-setup.jsx";
const api = async () => ({ android: { version: "1.0.0", kind: "debug", filename: "noyau-1.0.0-android-debug.apk", url: "/api/projects/project-1234-abcdef/files/noyau-1.0.0-android-debug.apk" }, ios: null });
createRoot(document.getElementById("root")).render(<div className="settings-list"><MobileApplicationSettings api={api} /></div>);
