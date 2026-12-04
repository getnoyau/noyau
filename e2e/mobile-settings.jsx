// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { MobileApplicationSettings } from "../apps/web/src/mobile-setup.jsx";
import { BiometricSettings } from "../apps/web/src/native-biometric.jsx";

const api = async (path) => path === "/api/mobile/releases" ? { android: { version: "0.139.0", kind: "debug", filename: "fixture.apk", url: "/api/projects/project-test-123456/files/fixture.apk" }, ios: null } : { devices: [] };
createRoot(document.getElementById("root")).render(<main><h1>Réglages</h1><MobileApplicationSettings api={api} /><BiometricSettings profileId="owner" api={api} /></main>);
