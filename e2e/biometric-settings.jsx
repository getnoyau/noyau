// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { BiometricSettings } from "../apps/web/src/native-biometric.jsx";
import "../apps/web/src/styles.css";
const api = async () => ({ devices: [] });
createRoot(document.getElementById("root")).render(<div className="settings-list"><BiometricSettings profileId="owner" api={api} /></div>);
