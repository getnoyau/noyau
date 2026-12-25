// SPDX-License-Identifier: AGPL-3.0-only
// One image of a video of a project's shared files, for a plugin page that cannot read the file itself.
// Read like the previews of Files: the browser fetches the beginning of the video, not all of it.
const SIDE = 480;
const WAIT_MS = 8000;
const AT_SECONDS = 0.5;
const RUNNING_MAX = 2;

const running = new Set();
async function turn(work) {
  while (running.size >= RUNNING_MAX) await Promise.race(running);
  const job = work();
  const settled = job.catch(() => {}).finally(() => running.delete(settled));
  running.add(settled);
  return job;
}

const event = (node, good) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("timeout")), WAIT_MS);
  node.addEventListener(good, () => { clearTimeout(timer); resolve(); }, { once: true });
  node.addEventListener("error", () => { clearTimeout(timer); reject(new Error("unreadable")); }, { once: true });
});

async function draw(source) {
  const video = Object.assign(document.createElement("video"), { muted: true, playsInline: true, preload: "auto", tabIndex: -1 });
  // WebKit only paints a video that is in the page: out of it the canvas stays empty.
  video.setAttribute("aria-hidden", "true");
  video.style.cssText = "position: fixed; left: 0; top: 0; width: 2px; height: 2px; opacity: .01; pointer-events: none";
  document.body.append(video);
  try {
    const ready = event(video, "loadeddata");
    video.src = source;
    await ready;
    // Only its sound can be read here, as for HEVC in most Chromium browsers.
    if (!video.videoWidth) throw new Error("unreadable");
    if (video.duration > AT_SECONDS * 2) { const moved = event(video, "seeked"); video.currentTime = AT_SECONDS; await moved; }
    const scale = Math.min(1, SIDE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(video.videoWidth * scale)), height: Math.max(1, Math.round(video.videoHeight * scale)) });
    const pen = canvas.getContext("2d");
    pen.drawImage(video, 0, 0, canvas.width, canvas.height);
    // Nothing was painted: the page shows its icon rather than a black square.
    if (!pen.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[3]) throw new Error("nothing painted");
    return canvas.toDataURL("image/jpeg", 0.72);
  } finally {
    // Stops the download.
    video.removeAttribute("src");
    video.load();
    video.remove();
  }
}

// A JPEG data URL, or null when this browser cannot read the video.
export async function projectVideoStill(api, projectId, name) {
  const file = `/api/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(name)}`;
  return turn(async () => {
    const { grant } = await api(`${file}/grant`);
    return draw(`${file}?inline=1&grant=${encodeURIComponent(grant)}`);
  }).catch(() => null);
}
