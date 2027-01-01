// SPDX-License-Identifier: AGPL-3.0-only
// File name given to a downloaded gallery video: its title without the characters a file system refuses.
export function galleryVideoName(title, value) {
  const extension = /\.(mp4|webm|mov|m4v)$/i.exec(value || "")?.[1].toLowerCase() || "mp4";
  // eslint-disable-next-line no-control-regex
  const base = String(title || "").replace(/[/\\:*?"<>|\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+|\.+$/g, "").slice(0, 100).trim();
  return `${base || "video"}.${extension}`;
}
