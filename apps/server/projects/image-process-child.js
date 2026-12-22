// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The process of image-process.js: one image at a time, received as bytes and answered as a size or a WebP.
import sharp from "sharp";

const PIXELS_MAX = 64_000_000;
const QUALITIES = [84, 70, 50];
const DENSITY_MIN = 72;
const DENSITY_MAX = 2400;
const WATCH_MS = 50;
const memoryMax = Number(process.env.NOYAU_IMAGE_MEMORY_MB) * 1024 * 1024;

// An ordinary exit waits for the decoder's threads, which may be the ones that never end.
const stop = () => process.kill(process.pid, "SIGKILL");
// The decoder works on other threads, so this keeps running, and it sees the memory they take.
setInterval(() => { if (process.memoryUsage.rss() > memoryMax) stop(); }, WATCH_MS);
process.on("disconnect", stop);
sharp.cache(false);
sharp.concurrency(2);

/** @param {Buffer} bytes */
async function sizeOf(bytes) {
  const { width, height, orientation } = await sharp(bytes, { limitInputPixels: PIXELS_MAX }).metadata();
  if (!width || !height) return null;
  return (orientation || 1) >= 5 ? { width: height, height: width } : { width, height };
}

/** @param {{ bytes: Buffer, side: number, vector: boolean, maxBytes: number }} job */
async function draw({ bytes, side, vector, maxBytes }) {
  const size = await sizeOf(bytes);
  // A vector is drawn at the size asked for, not enlarged from its own.
  const density = vector && size ? Math.min(DENSITY_MAX, Math.max(DENSITY_MIN, DENSITY_MIN * side / Math.max(size.width, size.height))) : undefined;
  const image = sharp(bytes, { limitInputPixels: PIXELS_MAX, ...(density ? { density } : {}) }).rotate().resize(side, side, { fit: "inside", withoutEnlargement: !vector });
  for (const quality of QUALITIES) {
    const { data, info } = await image.clone().webp({ quality }).toBuffer({ resolveWithObject: true });
    if (data.length <= maxBytes) return { width: info.width, height: info.height, data: `data:image/webp;base64,${data.toString("base64")}` };
  }
  return { data: null };
}

process.on("message", async (/** @type {any} */ job) => {
  const bytes = Buffer.from(job.bytes);
  const answer = await (job.kind === "size" ? sizeOf(bytes) : draw({ ...job, bytes })).catch(() => null);
  process.send?.(answer);
});
