# 3D logo of the homepage

Seamless 10 s loop (300 frames, 30 fps), one per theme, published as `apps/site/media/logo3d-{dark,light}.webp` (still) and `logo3d-loop-{dark,light}.avif`.
Needs Blender 5.2 with an OptiX GPU, then Python with `pillow` (AVIF) and `numpy`.

```bash
node scripts/site-logo/icons.mjs /tmp/logo/icons
for theme in dark light; do
  blender -b --factory-startup --python-exit-code 1 -P scripts/site-logo/render.py -- $theme /tmp/logo/icons /tmp/logo/$theme
  python3 scripts/site-logo/encode.py $theme /tmp/logo/$theme apps/site/media
done
# Transparent frames the first homepage scene turns at its own pace (apps/site/film.js)
python3 scripts/site-logo/sprite.py /tmp/logo/dark apps/site/media
```
