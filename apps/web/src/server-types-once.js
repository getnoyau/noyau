// SPDX-License-Identifier: AGPL-3.0-only
import { compareVersions } from "../../../packages/shared/plugin-manifest.js";

// From this version a submitId is typed once, whichever way it arrives (apps/server/submit-ids.js).
const SINCE = "0.400.1";

export async function serverTypesOnce(fetchImpl = fetch) {
  try {
    const info = await (await fetchImpl("/version.json", { cache: "no-store" })).json();
    return compareVersions(String(info.version), SINCE) >= 0;
  } catch { return false; }
}
