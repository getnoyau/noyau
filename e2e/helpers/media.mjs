// SPDX-License-Identifier: AGPL-3.0-only
// A fake microphone that never prompts, per browser (`test.use(FAKE_MICROPHONE)`).
// Chromium takes command-line switches, Firefox preferences; WebKit ships mock capture devices.
const CHROMIUM_ARGS = ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"];
const FIREFOX_PREFS = { "media.navigator.streams.fake": true, "media.navigator.permission.disabled": true };

export const FAKE_MICROPHONE = {
  launchOptions: [async ({ browserName }, use) => use(browserName === "chromium" ? { args: CHROMIUM_ARGS } : browserName === "firefox" ? { firefoxUserPrefs: FIREFOX_PREFS } : {}), { scope: "worker" }],
  // Firefox has no microphone permission to grant: the preference above stands in for it.
  permissions: async ({ browserName }, use) => use(browserName === "firefox" ? [] : ["microphone"]),
};
