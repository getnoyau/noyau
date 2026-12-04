// SPDX-License-Identifier: AGPL-3.0-only
import { lazyView } from "../view-skeleton.jsx";

// Shared so the phone navigation can fetch the settings before the gear is tapped (no skeleton frame).
export const SettingsView = lazyView(() => import("./settings-view.jsx"), "SettingsView", "settings");
