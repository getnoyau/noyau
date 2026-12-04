// SPDX-License-Identifier: AGPL-3.0-only
import { Clipboard } from "@capacitor/clipboard";
import { isNative } from "./native-mobile.js";

export async function writeClipboard(text) {
  if (isNative) {
    try {
      await Clipboard.write({ string: text });
      return true;
    } catch { /* on retombe sur la methode web */ }
  }
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* on retombe sur la methode historique */ }
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
  document.body.appendChild(area);
  area.select();
  area.setSelectionRange(0, text.length);
  const copied = document.execCommand("copy");
  area.remove();
  return copied;
}
