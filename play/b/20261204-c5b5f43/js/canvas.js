// The canvas box, in integer pixels. h is the window height less the footer.
// Landscape (h <= viewportW): fill the available area, clamped to an aspect between 4:3 and 21:9,
// and when the window is outside that range the box takes the nearest bound (the page centres it).
// Portrait: the 9:16 box, led by the height, led by the width when that would overflow.
export function canvasBox(viewportW, viewportH, footerH) {
  const h = Math.max(0, viewportH - footerH);
  if (h <= viewportW) {
    if (viewportW * 9 > h * 21) return { width: Math.floor(h * 21 / 9), height: h };
    if (viewportW * 3 < h * 4) return { width: viewportW, height: Math.floor(viewportW * 3 / 4) };
    return { width: viewportW, height: h };
  }
  let height = h;
  let width = Math.floor(height * 9 / 16);
  if (width > viewportW) {
    width = viewportW;
    height = Math.floor(width * 16 / 9);
  }
  return { width, height };
}
