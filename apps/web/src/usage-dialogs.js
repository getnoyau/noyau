// SPDX-License-Identifier: AGPL-3.0-only
import { lazyComponent } from "./lazy-component.jsx";

// Opened on a click: fetched at idle (app/lazy-views.jsx) so they show without a wait.
export const UsageDialog = lazyComponent(() => import("./usage.jsx"), "UsageDialog");
export const QuotaStatsDialog = lazyComponent(() => import("./quota-stats.jsx"), "QuotaStatsDialog");
