// SPDX-License-Identifier: AGPL-3.0-only
const HOUR_MS = 3_600_000;
// Points come once a minute: a longer silence is a hole (machine asleep, server stopped), not a straight line.
const GAP_MS = 180_000;

export function levelOf(value, warn = 70, alert = 85) {
  if (!Number.isFinite(value)) return "idle";
  return value >= alert ? "alert" : value >= warn ? "warn" : "ok";
}

/** Lines of the last hour on a 0-100 % scale, [[x, y], …] each, cut where readings are missing. */
export function curveSegments(points, { now, width, height }) {
  const segments = [];
  let previous = null;
  for (const { at, percent } of points) {
    const x = Math.round((1 - (now - at) / HOUR_MS) * width * 10) / 10;
    if (x < 0) continue;
    const point = [Math.min(width, x), Math.round((1 - percent / 100) * height * 10) / 10];
    if (previous !== null && at - previous <= GAP_MS) segments.at(-1).push(point);
    else segments.push([point]);
    previous = at;
  }
  return segments.filter((line) => line.length > 1);
}
