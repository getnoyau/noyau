#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Lab measurements, never field CWV. Example: node scripts/perf/browser.mjs http://127.0.0.1:5386/ 5
import { chromium } from 'playwright';
const url = new URL(process.argv[2] || 'http://127.0.0.1:5386/');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('Only isolated localhost servers may be measured');
const count = Number(process.argv[3] || 5);
if (!Number.isInteger(count) || count < 1 || count > 30) throw new Error('Run count must be 1–30');
const browser = await chromium.launch({ headless: true });
const samples = [];
try {
  for (let i = 0; i < count; i++) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, locale: process.env.PERF_LOCALE || 'en-US', serviceWorkers: 'block' });
    try {
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6 * 1000 * 1000 / 8, uploadThroughput: 750 * 1000 / 8, connectionType: 'cellular4g' });
      await page.addInitScript(() => {
        window.__perf = { lcp: null, cls: 0 };
        new PerformanceObserver(list => { for (const entry of list.getEntries()) window.__perf.lcp = entry.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
        let session = 0, first = 0, last = 0;
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            if (entry.hadRecentInput) continue;
            if (session && entry.startTime - last < 1000 && entry.startTime - first < 5000) session += entry.value;
            else { first = entry.startTime; session = entry.value; }
            last = entry.startTime;
            window.__perf.cls = Math.max(window.__perf.cls, session);
          }
        }).observe({ type: 'layout-shift', buffered: true });
      });
      await page.goto(url.href, { waitUntil: 'load', timeout: 120000 });
      await page.waitForTimeout(5000);
      samples.push(await page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0];
        const paint = Object.fromEntries(performance.getEntriesByType('paint').map(e => [e.name, e.startTime]));
        return { ...window.__perf, fcp: paint['first-contentful-paint'] ?? null, domContentLoaded: nav.domContentLoadedEventEnd, load: nav.loadEventEnd, transferBytes: performance.getEntriesByType('resource').reduce((n, e) => n + e.transferSize, nav.transferSize) };
      }));
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
console.log(JSON.stringify({ url: url.origin + url.pathname, profile: '390x844, CPU x4, 150ms RTT, 1.6Mbps down, 750Kbps up, cold context, SW blocked', samples, note: 'Lab LCP and CLS session-window maximum sampled 5s after load, not field CWV. No interaction performed; INP not measured.' }, null, 2));
