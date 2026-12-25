// SPDX-License-Identifier: AGPL-3.0-only
// Some browsers draw an SVG that has only a viewBox in a 300 x 150 box, squeezed to the canvas (seen on a Mac); the engines here report 150 x 150 and draw it whole.
export const squeezeSizelessSvg = (context) => context.addInitScript(() => {
  const draw = CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage = function drawImage(image, x, y, width, height, ...rest) {
    const isSizeless = image instanceof HTMLImageElement && !rest.length && image.naturalWidth === 150 && image.naturalHeight === 150;
    return isSizeless ? draw.call(this, image, x + width / 4, y, width / 2, height) : draw.call(this, image, x, y, width, height, ...rest);
  };
});
