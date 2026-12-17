// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { tr, trCount } from "./i18n.js";
import "./quota-forecast.css";

const PROVIDER = { claude: "Claude", codex: "Codex" };
const cache = new Map();

// One plain sentence before a multi-agent launch: how much of the weekly limit similar agents used last week.
export function QuotaForecast({ api, agents = 1, className = "" }) {
  const count = Math.max(1, Math.round(Number(agents) || 1));
  const [forecast, setForecast] = useState(() => cache.get(count) || null);
  useEffect(() => {
    let alive = true;
    if (cache.has(count)) { setForecast(cache.get(count)); return () => { alive = false; }; }
    api(`/api/quota-forecast?agents=${count}`)
      .then((result) => { cache.set(count, result); if (alive) setForecast(result); })
      .catch(() => { if (alive) setForecast(null); });
    return () => { alive = false; };
  }, [api, count]);
  if (!forecast) return null;
  const best = forecast.providers?.[0];
  const text = best
    ? trCount(count, "forecast.oneAgent", "forecast.manyAgents", best.total.low, best.total.high, PROVIDER[best.provider] || best.provider, best.basis)
    : tr("forecast.notEnoughHistory");
  return <p className={`quota-forecast ${best ? "" : "empty"} ${className}`.trim()} role="note" data-testid="quota-forecast"><strong>{tr("forecast.title")}</strong> {text}</p>;
}
