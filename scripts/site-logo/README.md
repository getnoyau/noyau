# 3D logo of the homepage

Seamless 10 s loop (300 frames, 30 fps), one per theme, published as `apps/site/media/logo3d-{dark,light}.{mp4,webp}`.
Needs Blender 5.2 with an OptiX GPU, then Python with `pillow`, `numpy` and `ffmpeg`.

```bash
node scripts/site-logo/icons.mjs /tmp/logo/icons
for theme in dark light; do
  blender -b --factory-startup --python-exit-code 1 -P scripts/site-logo/render.py -- $theme /tmp/logo/icons /tmp/logo/$theme
  python3 scripts/site-logo/encode.py $theme /tmp/logo/$theme apps/site/media
done
```
