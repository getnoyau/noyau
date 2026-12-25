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
  const video = Object.assign(document.createElement("video"), { muted: true, playsInline: true, preload: "auto" });
  try {
    const ready = event(video, "loadeddata");
    video.src = source;
    await ready;
    if (video.duration > AT_SECONDS * 2) { const moved = event(video, "seeked"); video.currentTime = AT_SECONDS; await moved; }
    const scale = Math.min(1, SIDE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(video.videoWidth * scale)), height: Math.max(1, Math.round(video.videoHeight * scale)) });
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.72);
  } finally {
    // Stops the download.
    video.removeAttribute("src");
    video.load();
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
