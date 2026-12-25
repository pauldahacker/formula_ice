// THE CUBE ON THE LOADING SCREEN, drifting round the 8 (core/loading.html, which carries this function in the page itself).
// ONE FUNCTION, SELF-CONTAINED: its text is handed to a worker, which draws on a canvas of its own thread, because the page is
// frozen for a second or more while the road is built and a cube that stopped there would look broken. Where a browser has no
// such canvas the page draws it. The poses and the way round were drawn by the game (scripts/makeloading.mjs).
// WHERE IT IS COMES FROM THE CLOCK, so a page that hands over to another shows the same cube going on.
function driftLoop(canvas, sheet, way, still) {
  var LAP_MS = 2400, LONG = 0.66, STEPS = 34; // a lap, the trail's share of it, and how many shades it fades through
  var pen = canvas.getContext('2d'), path = way.path, points = path.length / 6, k = canvas.width / way.w, half = way.sprite / 2;
  var on = function (lap, c) { // number `c` of the six at this share of the lap, between the two points it falls between
    var i = ((lap % 1) + 1) % 1 * points, a = Math.floor(i), b = (a + 1) % points;
    return path[a * 6 + c] + (path[b * 6 + c] - path[a * 6 + c]) * (i - a);
  };
  var gone = false;
  function draw() {
    if (gone) return;
    var lap = still ? 0.62 : (Date.now() % LAP_MS) / LAP_MS, s, j, n;
    pen.setTransform(k, 0, 0, k, 0, 0);
    pen.clearRect(0, 0, way.w, way.h);
    // The trail: the same ribbon laid over itself from its longest to its shortest, each a little more ice. One shape each, so
    // no joints show, and where it crosses itself it is no thicker.
    for (s = STEPS; s > 0; s--) {
      var long = LONG * s / STEPS, near = 1 - s / STEPS;
      n = Math.max(2, Math.round(long * points));
      pen.beginPath();
      for (j = 0; j <= n; j++) pen.lineTo(on(lap - long * j / n, 0), on(lap - long * j / n, 1));
      for (j = n; j >= 0; j--) pen.lineTo(on(lap - long * j / n, 2), on(lap - long * j / n, 3));
      pen.fillStyle = 'rgba(' + Math.round(120 + 110 * near) + ',' + Math.round(190 + 58 * near) + ',255,0.065)';
      pen.fill();
    }
    var f = Math.round(lap * way.frames) % way.frames;
    pen.drawImage(sheet, (f % way.cols) * way.sprite, Math.floor(f / way.cols) * way.sprite, way.sprite, way.sprite, on(lap, 4) - half, on(lap, 5) - half, way.sprite, way.sprite);
    if (!still) requestAnimationFrame(draw);
  }
  draw();
  return function () { gone = true; };
}
