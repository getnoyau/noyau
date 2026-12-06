// SPDX-License-Identifier: AGPL-3.0-only
// The core agent row must not look selected while another conversation is open, nor sit far from the next section.
import { test, expect } from "@playwright/test";
import { seedDemo } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

test.use({ serviceWorkers: "block", viewport: { width: 1280, height: 800 } });

for (const theme of ["noyau", "light"]) {
  test(`core agent at rest reads as a plain row (${theme})`, async ({ page }) => {
    await seedDemo(page, { theme });
    await page.goto("/?demo=1&session=demo-atlas-checkout");
    const core = page.locator(".ny-agent-nav .ny-thread-row.is-core .ny-thread");
    await expect(core).toBeVisible();
    await waitForAnimations(page);
    const look = await page.evaluate(() => {
      const row = document.querySelector(".ny-agent-nav .ny-thread-row.is-core .ny-thread");
      const plain = [...document.querySelectorAll(".ny-agent-nav .ny-thread-row:not(.is-core) .ny-thread:not(.active)")][0];
      const style = (node) => { const s = getComputedStyle(node); return { border: s.borderTopWidth + " " + s.borderTopColor, background: s.backgroundImage + " " + s.backgroundColor, height: node.getBoundingClientRect().height }; };
      const lane = document.querySelector(".ny-agent-nav .lane-core");
      const next = lane.nextElementSibling;
      const label = next?.querySelector("[class*=label], [class*=head], h3, button") || next;
      const gap = Math.round(next.getBoundingClientRect().top - lane.getBoundingClientRect().bottom);
      const sibling = [...document.querySelectorAll(".ny-agent-nav > *")].filter((node) => node !== lane && node.getBoundingClientRect().height > 0);
      const gaps = sibling.slice(0, -1).map((node, index) => Math.round(sibling[index + 1].getBoundingClientRect().top - node.getBoundingClientRect().bottom));
      const nameStyle = (selector) => [...new Set([...document.querySelectorAll(`.ny-agent-nav ${selector} .ny-row-name > strong`)].map((node) => { const s = getComputedStyle(node); return `${s.color} ${s.fontWeight}`; }))];
      const names = nameStyle(".ny-thread:not(.active):not(.unread):not(:hover)");
      const coreName = nameStyle(".ny-thread-row.is-core .ny-thread:not(.active):not(.unread)");
      return { names, coreName, core: style(row), plain: plain && style(plain), gap, gaps, next: next?.className, label: label?.textContent?.trim().slice(0, 30) };
    });
    console.log(JSON.stringify(look));
    await page.locator(".ny-agent-nav").screenshot({ path: `.data/e2e-results/core-agent-rest-${theme}.png` });
    // Read, closed agents share one name style, and the core agent is not forced brighter than them.
    expect(look.names).toHaveLength(1);
    expect(look.coreName).toEqual(look.names);
    expect(look.core.border).toBe(look.plain.border);
    expect(look.core.background).toBe(look.plain.background);
    expect(look.gap).toBeLessThanOrEqual(Math.max(...look.gaps, 8));
  });
}
