// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { PasskeySettings } from "../apps/web/src/passkeys/passkey-ui.jsx";
import "../apps/web/src/styles.css";
const api = async (path, options = {}) => {
  const response = await fetch(path, { ...options, headers: { "Content-Type": "application/json", Authorization: `Bearer ${new URLSearchParams(location.search).get("token")}` } });
  if (response.status === 204) return null;
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error), { status: response.status });
  return body;
};
createRoot(document.getElementById("root")).render(<div className="settings-list"><PasskeySettings profileId="atlas" api={api} /></div>);
