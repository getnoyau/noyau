"""Puts the rendered frames on the page color, adds the glow of the dark theme, writes the still and the loop.

Usage: python3 encode.py <dark|light> <frames dir> <media dir>
"""
import glob
import subprocess
import sys
from multiprocessing import Pool

import numpy as np
from PIL import Image, ImageFilter

THEME, FRAMES_DIR, MEDIA_DIR = sys.argv[1:4]
PAGE_COLORS = {"dark": (10, 13, 12), "light": (246, 247, 244)}
GLOW_TINT = np.array([0.75, 1, 0.45])
# Blur radius as a share of the height, strength.
GLOW_LAYERS = ((0.012, 0.22), (0.045, 0.26), (0.14, 0.42))
FPS = 30


def finish(path):
    frame = np.asarray(Image.open(path).convert("RGBA")).astype(float) / 255
    alpha = frame[..., 3:]
    lit = frame[..., :3] * alpha
    color = lit + (1 - alpha) * np.array(PAGE_COLORS[THEME]) / 255
    if THEME == "dark":
        height, width = color.shape[:2]
        bright = Image.fromarray((np.clip(lit - 0.35, 0, 1) * GLOW_TINT * 255).astype("uint8"))
        glow = sum(np.asarray(bright.filter(ImageFilter.GaussianBlur(height * radius))).astype(float) / 255 * gain for radius, gain in GLOW_LAYERS)
        # Same fine grain on every frame: it hides the banding of the glow without flickering.
        color = 1 - (1 - color) * (1 - np.clip(glow, 0, 1)) + np.random.default_rng(1).normal(0, 0.005, (height, width, 1))
    return Image.fromarray((np.clip(color, 0, 1) * 255).astype("uint8"))


paths = sorted(glob.glob(f"{FRAMES_DIR}/*.png"))
first = finish(paths[0])
first.save(f"{MEDIA_DIR}/logo3d-{THEME}.webp", quality=88, method=6)
bt709 = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"]
command = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{first.width}x{first.height}", "-r", str(FPS), "-i", "-"]
command += ["-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", *bt709, "-c:v", "libx264", "-preset", "veryslow", "-crf", "24", "-an", "-movflags", "+faststart", f"{MEDIA_DIR}/logo3d-{THEME}.mp4"]
encoder = subprocess.Popen(command, stdin=subprocess.PIPE)
with Pool() as pool:
    for image in pool.imap(finish, paths):
        encoder.stdin.write(image.tobytes())
encoder.stdin.close()
sys.exit(encoder.wait())
