// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import AccessCreateDialog from "../apps/web/src/access-create.jsx";
import "../apps/web/src/design/touch.css";

// Bench: the window a plugin opens to connect a service, against a mocked API.
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...(options.headers || {}), "content-type": "application/json" } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || `Error ${response.status}`), { status: response.status });
  return body;
}

const { service = "zernio", name = "Zernio" } = Object.fromEntries(new URLSearchParams(location.search));

createRoot(document.getElementById("root")).render(
  <AccessCreateDialog api={api} plugin={{ id: "social", name: "Social" }} project={{ id: "shop", name: "Shop" }} serviceId={service} serviceName={name} connection={service} onClose={(setup) => { window.closedWith = setup; }} />,
);
