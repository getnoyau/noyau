// SPDX-License-Identifier: AGPL-3.0-only
// Layout stability helpers: record every element shift (Layout Instability API) between a view's first paint and its data.

// Starts recording in the page. Call right before the action that opens the view.
export async function startShiftLog(page) {
  await page.evaluate(() => {
    window.__shiftLog?.observer.disconnect();
    const describe = (node) => {
      if (!node || node.nodeType !== 1) return node?.parentElement ? describe(node.parentElement) : "#text";
      const classes = typeof node.className === "string" ? node.className.trim().split(/\s+/).filter(Boolean).slice(0, 3).join(".") : "";
      return `${node.tagName.toLowerCase()}${classes ? `.${classes}` : ""} "${(node.textContent || "").trim().slice(0, 24)}"`;
    };
    const log = { shifts: [], scroll: [], start: performance.now() };
    log.observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) for (const source of entry.sources || []) {
        const { previousRect: from, currentRect: to } = source;
        // An element entering or leaving the viewport has an empty rect on one side: not a move.
        if (!from.width || !to.width) continue;
        log.shifts.push({ at: Math.round(entry.startTime - log.start), node: describe(source.node), dx: Math.round(to.x - from.x), dy: Math.round(to.y - from.y) });
      }
    });
    log.observer.observe({ type: "layout-shift" });
    let frames = 0;
    const sample = () => { log.scroll.push({ y: Math.round(scrollY), title: document.querySelector(".content h1")?.textContent || "" }); if (++frames < 120) requestAnimationFrame(sample); };
    requestAnimationFrame(sample);
    window.__shiftLog = log;
  });
}

// Shifts larger than `max` px recorded since startShiftLog, and the document scroll when the new view first shows.
export async function readShiftLog(page, { max = 4, ignore = [] } = {}) {
  return page.evaluate(({ max, ignore }) => {
    const log = window.__shiftLog;
    log.observer.takeRecords();
    const shifts = log.shifts.filter((shift) => (Math.abs(shift.dx) > max || Math.abs(shift.dy) > max) && !ignore.some((part) => shift.node.includes(part)));
    // Document scroll on the first frame that shows the new view's title: anything but 0 paints the view offset.
    const first = log.scroll.find((frame) => frame.title && frame.title !== log.scroll[0].title);
    return { shifts, scrollAtOpen: first ? first.y : null };
  }, { max, ignore });
}
