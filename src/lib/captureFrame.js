// Draws one frame and snapshots the canvas in the same task. A GPU canvas is
// cleared after it is composited, so reading it later would give a blank image.
export function captureFrame(render, canvas) {
  render();
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Canvas capture failed"))),
      "image/png"
    );
  });
}
