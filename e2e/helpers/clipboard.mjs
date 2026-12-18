// SPDX-License-Identifier: AGPL-3.0-only
// Clipboard access for specs that read back what the app copied.
// Only Chromium knows the clipboard-read/clipboard-write permissions; WebKit and Firefox get an in-page clipboard instead.
const CLIPBOARD_PERMISSIONS = ["clipboard-read", "clipboard-write"];

function inPageClipboard() {
  if (window.__noyauTestClipboard || !navigator.clipboard) return;
  window.__noyauTestClipboard = true;
  let text = "";
  const clipboard = navigator.clipboard;
  const define = (name, value) => Object.defineProperty(clipboard, name, { configurable: true, value });
  const writeSystem = clipboard.writeText?.bind(clipboard);
  // Still tried on the system clipboard, so a real Ctrl+V can paste it where the browser allows it.
  define("writeText", async (value) => { text = String(value); await writeSystem?.(text).catch(() => {}); });
  define("readText", async () => text);
  define("write", async (items) => {
    for (const item of items) if (item.types.includes("text/plain")) text = await (await item.getType("text/plain")).text();
  });
}

const browserNameOf = (context) => context.browser()?.browserType().name() || "chromium";

/** Lets `navigator.clipboard.readText()` return what the app copied, in every browser. */
export async function allowClipboard(context, { origin } = {}) {
  if (browserNameOf(context) === "chromium") return context.grantPermissions(CLIPBOARD_PERMISSIONS, origin ? { origin } : undefined);
  await context.addInitScript(inPageClipboard);
  await Promise.all(context.pages().map((page) => page.evaluate(inPageClipboard).catch(() => {})));
}
