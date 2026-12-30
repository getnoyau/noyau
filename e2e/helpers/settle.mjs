// SPDX-License-Identifier: AGPL-3.0-only
// State-based waits that replace fixed `waitForTimeout` pauses.

/** Animations ending later than this are decorative loops (skeletons, spinners), not a transition to wait for. */
const MAX_ANIMATION_WAIT_MS = 3000;

/**
 * Resolves once every short CSS animation and transition has ended and two frames were painted. target: the page, or a
 * locator for the animations of one element; subtree: false leaves out its descendants.
 */
export async function waitForAnimations(target, { subtree = true } = {}) {
  const root = "goto" in target ? await target.evaluateHandle(() => document) : target;
  await root.evaluate(async (node, { maxWaitMs, subtree }) => {
    const endsSoon = (animation) => {
      const timing = animation.effect?.getComputedTiming?.();
      if (!timing || timing.endTime === Infinity) return false;
      return timing.endTime - (timing.localTime ?? 0) <= maxWaitMs;
    };
    const running = () => node.getAnimations({ subtree }).filter((animation) => animation.playState === "running" && endsSoon(animation));
    for (let round = 0; round < 5; round++) {
      // Watched frame by frame: Chromium can leave `finished` pending for good when it is read as the animation ends.
      let watched = running();
      if (!watched.length) break;
      while (watched.length) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const current = new Set(running());
        watched = watched.filter((animation) => current.has(animation));
      }
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, { maxWaitMs: MAX_ANIMATION_WAIT_MS, subtree });
}

const QUIET_MS = 150;
const inFlight = new WeakMap();

// Playwright has no list of the requests in progress: count them from the first call for this page, before it loads anything.
export function watchRequests(page) {
  if (inFlight.has(page)) return;
  const requests = new Set();
  inFlight.set(page, requests);
  page.on("request", (request) => requests.add(request));
  for (const end of ["requestfinished", "requestfailed"]) page.on(end, (request) => requests.delete(request));
}

/**
 * Resolves once the page stands still for 150 ms: nothing changed in it, no loading placeholder on screen, no request in progress.
 * After maxMs it resolves anyway, like a fixed pause of that length. Call watchRequests(page) before the page loads.
 */
export async function waitForQuietPage(page, { maxMs }) {
  const requests = inFlight.get(page);
  if (!requests) throw new Error("waitForQuietPage needs watchRequests(page) before the page loads");
  const deadline = Date.now() + maxMs;
  let isQuiet = false;
  while (!isQuiet && Date.now() < deadline) {
    const wasIdle = requests.size === 0;
    const isStill = await page.evaluate((quietMs) => new Promise((resolve) => {
      let hasChanged = false;
      const observer = new MutationObserver(() => { hasChanged = true; });
      observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
      setTimeout(() => { observer.disconnect(); resolve(!hasChanged && !document.querySelector("[aria-busy=true], .ny-loading-label")); }, quietMs);
    }), Math.min(QUIET_MS, Math.max(1, deadline - Date.now())));
    isQuiet = wasIdle && isStill && requests.size === 0;
  }
}

/** Waits until the element's bounding box stops moving for two consecutive frames. */
export async function waitForStableBox(locator) {
  await locator.evaluate(async (element) => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const key = () => {
      const box = element.getBoundingClientRect();
      return `${box.x},${box.y},${box.width},${box.height}`;
    };
    let previous = key();
    let stableFrames = 0;
    for (let round = 0; stableFrames < 2 && round < 120; round++) {
      await frame();
      const current = key();
      stableFrames = current === previous ? stableFrames + 1 : 0;
      previous = current;
    }
  });
}

/** Resolves once the DOM has not changed for quietMs (late data, buttons added after a fetch), or after maxMs. */
export async function waitForQuietDom(page, { quietMs = 500, maxMs = 6000 } = {}) {
  await page.evaluate(({ quietMs, maxMs }) => new Promise((resolve) => {
    // Timers only, no Date.now(): tests may freeze the clock.
    let quietTimer;
    const done = () => { observer.disconnect(); clearTimeout(quietTimer); clearTimeout(maxTimer); resolve(); };
    const observer = new MutationObserver(() => { clearTimeout(quietTimer); quietTimer = setTimeout(done, quietMs); });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    quietTimer = setTimeout(done, quietMs);
    const maxTimer = setTimeout(done, maxMs);
  }), { quietMs, maxMs });
}
