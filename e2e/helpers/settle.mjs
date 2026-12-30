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

/** Resolves once nothing in the page (elements, text, classes, styles) has changed for 150 ms, or after maxMs. */
export async function waitForQuietPage(page, { maxMs }) {
  await page.evaluate(({ quietMs, maxMs: most }) => new Promise((resolve) => {
    let timer;
    const observer = new MutationObserver(() => restart());
    const done = () => { clearTimeout(timer); clearTimeout(limit); observer.disconnect(); resolve(); };
    const restart = () => { clearTimeout(timer); timer = setTimeout(done, quietMs); };
    const limit = setTimeout(done, most);
    observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    restart();
  }), { quietMs: QUIET_MS, maxMs });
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
