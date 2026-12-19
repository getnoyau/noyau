// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useLayoutEffect, useRef, useState } from "react";

const VISIBLE_DAYS = { month: 31, quarter: 91 };
const MIN_DAY_WIDTH_PX = { month: 14, quarter: 6 };
const STRETCH_MS = 200;
// Today sits here in the first view: some past for context, more future to plan.
const TODAY_RATIO = 0.3;

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const easeOut = (progress) => 1 - (1 - progress) ** 3;

// Day width and scroll position. The width is one CSS variable on the canvas, so every bar, week line and label stretches
// together, and the scroll moves in the same frame to keep the anchor day still under the eye.
export function useTimelineScale({ zoom, range, today }) {
  const scrollerRef = useRef(null);
  const canvasRef = useRef(null);
  const shown = useRef({ dayWidth: 0, from: range.from, zoom });
  const [viewWidth, setViewWidth] = useState(0);
  const dayWidth = viewWidth ? Math.max(viewWidth / VISIBLE_DAYS[zoom], MIN_DAY_WIDTH_PX[zoom]) : 0;

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const measure = () => setViewWidth(scroller.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!dayWidth) return undefined;
    const scroller = scrollerRef.current;
    const canvas = canvasRef.current;
    const before = shown.current;
    const place = (width, anchorDay, anchorPx) => {
      canvas.style.setProperty("--nytl-day", width);
      scroller.scrollLeft = (anchorDay - range.from) * width - anchorPx;
      shown.current.dayWidth = width;
    };
    if (!before.dayWidth) {
      shown.current = { dayWidth, from: range.from, zoom };
      place(dayWidth, today, viewWidth * TODAY_RATIO);
      return undefined;
    }
    const scrollLeft = scroller.scrollLeft;
    // The marker stands at midday.
    const marker = today + 0.5;
    const todayPx = (marker - before.from) * before.dayWidth - scrollLeft;
    const isTodayVisible = todayPx >= 0 && todayPx <= viewWidth;
    const anchorPx = isTodayVisible ? todayPx : viewWidth / 2;
    const anchorDay = isTodayVisible ? marker : before.from + (scrollLeft + anchorPx) / before.dayWidth;
    const isZoomChange = before.zoom !== zoom;
    const startWidth = before.dayWidth;
    shown.current = { dayWidth: startWidth, from: range.from, zoom };
    if (!isZoomChange || prefersReducedMotion()) {
      place(dayWidth, anchorDay, anchorPx);
      return undefined;
    }
    place(startWidth, anchorDay, anchorPx);
    const startedAt = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const progress = Math.min(1, Math.max(0, (now - startedAt) / STRETCH_MS));
      place(startWidth + (dayWidth - startWidth) * easeOut(progress), anchorDay, anchorPx);
      if (progress < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [dayWidth, range.from, zoom, today, viewWidth]);

  const showDay = useCallback((day, { ratio = TODAY_RATIO } = {}) => {
    const scroller = scrollerRef.current;
    const left = (day - shown.current.from) * shown.current.dayWidth - scroller.clientWidth * ratio;
    scroller.scrollTo({ left, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, []);

  // First and last day on screen, fractional.
  const visibleDays = useCallback(() => {
    const { clientWidth, scrollLeft } = scrollerRef.current;
    const { from, dayWidth: width } = shown.current;
    return { start: from + scrollLeft / width, end: from + (scrollLeft + clientWidth) / width };
  }, []);

  return { scrollerRef, canvasRef, dayWidth, viewWidth, showDay, visibleDays };
}
