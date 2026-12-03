// SPDX-License-Identifier: AGPL-3.0-only
export function assess(samples, { maxRssGrowthMb = 256, maxFdGrowth = 20, maxRssSlopeMbPerMin = 3 } = {}) {
  if (samples.length < 3) throw new Error("At least three samples are required");
  const baseline = samples[0], final = samples.at(-1);
  const tail = samples.slice(Math.floor(samples.length / 2));
  const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
  const xs = tail.map((s) => s.seconds / 60), ys = tail.map((s) => s.rssMb);
  const mx = mean(xs), my = mean(ys);
  const denominator = xs.reduce((sum, x) => sum + (x - mx) ** 2, 0);
  if (!denominator) throw new Error("Samples must span a nonzero duration");
  const slope = xs.reduce((sum, x, i) => sum + (x - mx) * (ys[i] - my), 0) / denominator;
  const rssGrowthMb = final.rssMb - baseline.rssMb;
  const fdGrowth = final.fds - baseline.fds;
  const failures = [];
  if (rssGrowthMb > maxRssGrowthMb) failures.push(`RSS growth ${rssGrowthMb.toFixed(1)} MiB exceeds ${maxRssGrowthMb} MiB`);
  if (fdGrowth > maxFdGrowth) failures.push(`FD growth ${fdGrowth} exceeds ${maxFdGrowth}`);
  if (slope > maxRssSlopeMbPerMin) failures.push(`RSS slope ${slope.toFixed(2)} MiB/min exceeds ${maxRssSlopeMbPerMin}`);
  return { rssGrowthMb, fdGrowth, rssSlopeMbPerMin: slope, failures };
}
