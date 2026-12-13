// SPDX-License-Identifier: AGPL-3.0-only
// Raw screen pixels -> an image an engine or a phone can show.
import sharp from "sharp";

const SWAP_RED_BLUE = [[0, 0, 1], [0, 1, 0], [1, 0, 0]];
const POINTER_SIZE_PX = 24;
const pointerSvg = (sizePx) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="0 0 24 24"><path d="M2 2l7 18 2.6-7.4L19 10z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`);

// X11 leaves the 4th byte at 0, which sharp reads as fully transparent: the picture would come out black.
function makeOpaque(data) {
  const isAligned = data.byteOffset % 4 === 0;
  const bytes = isAligned ? data : new Uint8Array(data);
  const pixels = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length >> 2);
  for (let index = 0; index < pixels.length; index += 1) pixels[index] |= 0xff000000;
  return bytes;
}

// capture: { data (BGRX), widthPx, heightPx }; pointer: its position in the capture, drawn because the pixels leave it out.
export async function encodeScreen(capture, { maxWidthPx, pointer = null, format = "jpeg", quality = 60 }) {
  const widthPx = Math.min(capture.widthPx, Math.round(maxWidthPx) || capture.widthPx);
  const heightPx = Math.round(capture.heightPx * widthPx / capture.widthPx);
  const small = await sharp(makeOpaque(capture.data), { raw: { width: capture.widthPx, height: capture.heightPx, channels: 4 } })
    .removeAlpha().resize(widthPx, heightPx, { fit: "fill" }).recomb(SWAP_RED_BLUE).raw().toBuffer();
  let image = sharp(small, { raw: { width: widthPx, height: heightPx, channels: 3 } });
  const left = pointer ? Math.round(pointer.x * widthPx / capture.widthPx) : -1;
  const top = pointer ? Math.round(pointer.y * heightPx / capture.heightPx) : -1;
  if (left >= 0 && top >= 0 && left < widthPx - POINTER_SIZE_PX && top < heightPx - POINTER_SIZE_PX) image = image.composite([{ input: pointerSvg(POINTER_SIZE_PX), left, top }]);
  return { data: await (format === "png" ? image.png() : image.jpeg({ quality })).toBuffer(), widthPx, heightPx };
}
