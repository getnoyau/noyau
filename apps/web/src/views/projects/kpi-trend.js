// SPDX-License-Identifier: AGPL-3.0-only
// Change between two values of a figure written as text ("18,420 €", "6,4 %"); null when they are not two numbers of the same unit.
const FIGURE = /^([€$£¥]?)([+-]?\d[\d\s.,]*)(\D{0,12})$/;

function parseFigure(value) {
  const match = FIGURE.exec(String(value ?? "").replace(/[\u00a0\u202f]/g, " ").trim());
  if (!match) return null;
  const digits = match[2].trim().replace(/\s/g, "");
  const separators = digits.match(/[.,]/g) || [];
  const last = Math.max(digits.lastIndexOf("."), digits.lastIndexOf(","));
  // "1,240" and "1.234.567" group thousands; "6,4", "0.125" and the last separator of "1,240.50" are decimal.
  const isGrouped = separators.length > 0 && new Set(separators).size === 1 && /^[+-]?[1-9]\d{0,2}([.,]\d{3})+$/.test(digits);
  const plain = last < 0 || isGrouped ? digits.replace(/[.,]/g, "") : `${digits.slice(0, last).replace(/[.,]/g, "")}.${digits.slice(last + 1)}`;
  const number = Number(plain);
  if (!Number.isFinite(number)) return null;
  return { number, currency: match[1], unit: match[3].trim(), gap: /\s$/.test(match[2]) ? " " : "", decimals: last < 0 || isGrouped ? 0 : digits.length - last - 1 };
}

export function kpiTrend({ value, previous }, locale = "en-US") {
  const now = parseFigure(value);
  const before = parseFigure(previous);
  if (!now || !before || now.unit !== before.unit || now.currency !== before.currency || now.number === before.number) return null;
  const difference = now.number - before.number;
  const amount = Math.abs(difference).toLocaleString(locale, { maximumFractionDigits: Math.max(now.decimals, before.decimals) });
  return `${difference > 0 ? "+" : "−"}${now.currency}${amount}${now.unit && `${now.gap}${now.unit}`}`;
}

// Points of the figure's history that can be drawn: numbers of the unit of the latest value. Fewer than two: nothing to draw.
export function kpiSeries(history = []) {
  const points = history.map((point) => ({ ...point, figure: parseFigure(point.value) })).filter((point) => point.figure);
  const latest = points.at(-1)?.figure;
  const series = points.filter((point) => point.figure.unit === latest.unit && point.figure.currency === latest.currency).map(({ value, at, figure }) => ({ value, at, number: figure.number }));
  return series.length > 1 ? series : [];
}
