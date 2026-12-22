// SPDX-License-Identifier: AGPL-3.0-only
// The agent works on a reduced image of the screen (engines shrink larger ones anyway); its points are mapped back.
export const AGENT_MAX_WIDTH_PX = 1280;

const httpError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

export function scaledSize({ widthPx, heightPx }, maxWidthPx = AGENT_MAX_WIDTH_PX) {
  const scale = Math.min(1, maxWidthPx / widthPx);
  return { widthPx: Math.round(widthPx * scale), heightPx: Math.round(heightPx * scale), scale };
}

// A point of the reduced image -> the screen pixel under its centre.
export function toScreenPoint({ x, y }, screen, view = scaledSize(screen)) {
  const pointX = Number(x);
  const pointY = Number(y);
  if (x === null || y === null || !Number.isFinite(pointX) || !Number.isFinite(pointY) || pointX < 0 || pointY < 0 || pointX > view.widthPx || pointY > view.heightPx) {
    throw httpError(`Point outside the screen: use coordinates of the last screenshot (${view.widthPx}x${view.heightPx}).`);
  }
  const map = (value, from, to) => Math.min(to - 1, Math.floor((value + (view.scale < 1 ? 0.5 : 0)) * to / from));
  return { x: map(pointX, view.widthPx, screen.widthPx), y: map(pointY, view.heightPx, screen.heightPx) };
}

// A box of the screen -> the same box on the reduced image.
export function toViewBox({ x, y, width, height }, { scale }) {
  const reduced = (value) => Math.round(value * scale);
  return { x: reduced(x), y: reduced(y), width: reduced(width), height: reduced(height) };
}

// A box of the reduced image -> the same box on the screen, cut at its edges.
export function toScreenRegion(region, screen, view = scaledSize(screen)) {
  const from = toScreenPoint(region, screen, view);
  const width = Math.min(screen.widthPx - from.x, Math.round(Number(region.width) * screen.widthPx / view.widthPx));
  const height = Math.min(screen.heightPx - from.y, Math.round(Number(region.height) * screen.heightPx / view.heightPx));
  if (!(width >= 8) || !(height >= 8)) throw httpError("Region too small.");
  return { ...from, width, height };
}

// The window a press at this point reaches: windows() lists the topmost first.
export const windowAt = (windows, { x, y }) => windows.find((window) => !window.isMinimized && x >= window.x && x < window.x + window.width && y >= window.y && y < window.y + window.height);
