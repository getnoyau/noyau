// SPDX-License-Identifier: AGPL-3.0-only
import { noyauAlert } from "../dialog-host.jsx";
import { api } from "./api.js";

// Module requests from Settings: each one reloads the lists, and a failure is shown instead of thrown.
export function createModuleActions(refresh) {
  async function moduleRequest(path, options) {
    try {
      const result = await api(path, options);
      await refresh();
      return result;
    } catch (error) {
      noyauAlert(error.message);
      return null;
    }
  }
  const modulePath = (id, rest = "") => `/api/modules/${encodeURIComponent(id)}${rest}`;
  return {
    installModule: (id) => moduleRequest(modulePath(id, "/install"), { method: "POST" }),
    setModuleEnvironment: (id, environment) => moduleRequest(modulePath(id, "/environment"), { method: "PATCH", body: JSON.stringify({ environment }) }),
    removeModule: (id) => moduleRequest(modulePath(id), { method: "DELETE" }),
    toggleModule: (id, enabled) => moduleRequest(modulePath(id, "/toggle"), { method: "PATCH", body: JSON.stringify({ enabled }) }),
    runModuleAction: (id, actionId, body = {}) => moduleRequest(modulePath(id, `/actions/${encodeURIComponent(actionId)}${body.stop ? "/stop" : ""}`), { method: "POST", body: JSON.stringify(body) }),
    saveModuleSchedule: (id, scheduleId, time) => moduleRequest(modulePath(id, `/schedules/${encodeURIComponent(scheduleId)}`), { method: "PATCH", body: JSON.stringify({ time }) }),
    buildModule: (id, platform = "android") => moduleRequest(modulePath(id, "/builds"), { method: "POST", body: JSON.stringify({ platform }) }),
    refreshModuleBuilds: (id) => moduleRequest(modulePath(id, "/builds/refresh"), { method: "POST" }),
  };
}
