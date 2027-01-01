// SPDX-License-Identifier: AGPL-3.0-only
import { compareVersions } from "../../../packages/shared/plugin-manifest.js";

// From this version a submitId is typed once, whichever way it arrives (apps/server/submit-ids.js).
const SINCE = "0.400.1";

// true: it does. false: too old. null: it could not be asked, so ask again later.
export async function serverTypesOnce(fetchImpl = fetch) {
  try {
    const response = await fetchImpl("/version.json", { cache: "no-store" });
    const { version } = await response.json();
    return response.ok && version ? compareVersions(String(version), SINCE) >= 0 : null;
  } catch { return null; }
}
