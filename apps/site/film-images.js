// SPDX-License-Identifier: AGPL-3.0-only
// Worker of film.js: downloads a capture, decodes it and hands back its pixels, whole and at half size, on the graphics card where the browser allows it.
// On the page's own thread, the first drawing of a capture this large would hold up several frames.
var GAP_MS = 40, queue = Promise.resolve();
function bitmapOf(source, width, height) {
  var canvas = new OffscreenCanvas(width, height);
  canvas.getContext("2d").drawImage(source, 0, 0, width, height);
  var bitmap = canvas.transferToImageBitmap();
  // Without this the canvas keeps a second copy on the graphics card until the worker is cleaned up.
  canvas.width = canvas.height = 0;
  return bitmap;
}
onmessage = function (event) {
  var url = event.data.url, half = event.data.half;
  var download = fetch(url).then(function (response) { if (!response.ok) throw new Error(url); return response.blob(); });
  download.catch(function () {});
  // Downloads run together, conversions one by one with a pause: a burst would starve the page of the graphics card.
  queue = queue.then(function () { return download; }).then(function (blob) { return createImageBitmap(blob); }).then(function (decoded) {
    var full = bitmapOf(decoded, decoded.width, decoded.height), small = half ? bitmapOf(decoded, decoded.width / 2, decoded.height / 2) : null;
    decoded.close();
    postMessage({ url: url, full: full, half: small }, small ? [full, small] : [full]);
  }).catch(function () { postMessage({ url: url }); }).then(function () {
    return new Promise(function (resolve) { setTimeout(resolve, GAP_MS); });
  });
};
