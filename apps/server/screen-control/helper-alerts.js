// SPDX-License-Identifier: AGPL-3.0-only
// The installed Mac helper's own alerts (docs/macos-screen-helper.md, "Alerts"): a notification under Noyau's name that opens
// its page, and an idle time that leaves the agent's input out. null whenever it cannot say, so that the caller does without it:
// not installed, unreachable, or a helper older than these commands.
import { connectHelper, isInstalled, isMacScreenOff, isTestHelper } from "./drivers/macos/app.js";

export function helperAlerts({ env = process.env, connect = connectHelper, installed = isInstalled } = {}) {
  const isTest = isTestHelper(env);

  async function withHelper(work) {
    if (isMacScreenOff(env) || !installed({ isTest })) return null;
    let client = null;
    try {
      ({ client } = await connect({ isTest }));
      return await work(async (cmd, fields) => (await client.request(cmd, fields)).result);
    } catch {
      return null;
    } finally {
      client?.close();
    }
  }

  return {
    // mayAsk: the owner just clicked, so macOS may show its question about notifications.
    notify: ({ key, title, body, url, mayAsk = false }) => withHelper(async (request) => {
      const post = () => request("notify", { key, title, body, url, sound: true });
      const result = await post();
      if (!mayAsk || result?.reason !== "notDetermined") return result;
      await request("requestPermissions", { only: "notifications" });
      return post();
    }),
    dismiss: (key) => withHelper((request) => request("dismiss", { key })),
    idleMs: () => withHelper(async (request) => (await request("idle")).ms),
  };
}
