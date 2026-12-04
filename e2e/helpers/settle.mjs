// SPDX-License-Identifier: AGPL-3.0-only
// State-based waits that replace fixed `waitForTimeout` pauses.

/** Animations ending later than this are decorative loops (skeletons, spinners), not a transition to wait for. */
const MAX_ANIMATION_WAIT_MS = 3000;

/** Resolves once every short CSS animation and transition has ended and two frames were painted. */
export async function waitForAnimations(page) {
  await page.evaluate(async (maxWaitMs) => {
    const endsSoon = (animation) => {
      const timing = animation.effect?.getComputedTiming?.();
      if (!timing || timing.endTime === Infinity) return false;
      return timing.endTime - (timing.localTime ?? 0) <= maxWaitMs;
    };
    for (let round = 0; round < 5; round++) {
      const running = document.getAnimations().filter((animation) => animation.playState === "running" && endsSoon(animation));
      if (!running.length) break;
      await Promise.all(running.map((animation) => animation.finished.catch(() => {})));
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, MAX_ANIMATION_WAIT_MS);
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
