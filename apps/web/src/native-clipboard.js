// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "./i18n.js";

// One native clipboard read per user gesture; never poll or persist clipboard data.
export async function readNativeClipboard(clipboard, { imageOnly = false } = {}) {
  const { type, value } = await clipboard.read();
  if (!value) throw new Error(tr("native.clipboardEmpty"));
  if (type?.startsWith("image/") && value.startsWith("data:image/")) {
    const blob = await (await fetch(value)).blob();
    const ext = type.split("/")[1]?.replace("jpeg", "jpg") || "png";
    return { kind: "image", blob, type, ext };
  }
  if (!imageOnly && (type?.startsWith("text/") || !type)) return { kind: "text", value };
  throw new Error(tr(imageOnly ? "native.noImageInClipboard" : "native.clipboardContentUnsupported"));
}
