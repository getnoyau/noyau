"""Puts 60 frames of the logo, on a transparent background, in one image: the first homepage scene picks the frame it draws.

Usage: python3 sprite.py <frames dir> <media dir>
"""
import glob
import sys

from PIL import Image

FRAMES_DIR, MEDIA_DIR = sys.argv[1:3]
# Every 5th frame of the 300; film.js reads the same grid.
STEP, COLUMNS, ROWS = 5, 8, 8
WIDTH, HEIGHT = 440, 391

sheet = Image.new("RGBA", (WIDTH * COLUMNS, HEIGHT * ROWS))
for index, path in enumerate(sorted(glob.glob(f"{FRAMES_DIR}/*.png"))[::STEP]):
    sheet.paste(Image.open(path).resize((WIDTH, HEIGHT), Image.LANCZOS), (index % COLUMNS * WIDTH, index // COLUMNS * HEIGHT))
sheet.save(f"{MEDIA_DIR}/film-logo.avif", quality=55, speed=5)
