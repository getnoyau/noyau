// SPDX-License-Identifier: AGPL-3.0-only
// Worker of film.js: downloads a capture, decodes it and hands back pixels already on the graphics card where the browser allows it.
// On the page's own thread, the first drawing of a capture this large would hold up several frames.
var GAP_MS = 80, queue = Promise.resolve();
function convert(blob) {
  return createImageBitmap(blob).then(function (decoded) {
    var canvas = new OffscreenCanvas(decoded.width, decoded.height);
    canvas.getContext("2d").drawImage(decoded, 0, 0);
    decoded.close();
    return canvas.transferToImageBitmap();
  });
}
onmessage = function (event) {
  var url = event.data;
  var download = fetch(url).then(function (response) { if (!response.ok) throw new Error(url); return response.blob(); });
  download.catch(function () {});
  // Downloads run together, conversions one by one with a pause: a burst would starve the page of the graphics card.
  queue = queue.then(function () { return download; }).then(convert).then(function (bitmap) { postMessage({ url: url, bitmap: bitmap }, [bitmap]); }, function () { postMessage({ url: url }); }).then(function () {
    return new Promise(function (resolve) { setTimeout(resolve, GAP_MS); });
  });
};
