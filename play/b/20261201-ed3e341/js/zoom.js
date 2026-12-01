// Pure zoom math for the phone demo. State is {scale, panX, panY}; pan is the canvas offset inside
// the clipped box, in CSS px (always <= 0). Points passed to pinchState are in box coordinates.
export const MIN_SCALE = 1;
export const MAX_SCALE = 3;

export const fitState = () => ({ scale: 1, panX: 0, panY: 0 });

export function clampPan(state, box) {
  const lo = (size, scale) => size * (1 - scale);
  const clamp = (v, min) => Math.min(0, Math.max(min, v));
  return {
    scale: state.scale,
    panX: clamp(state.panX, lo(box.width, state.scale)) + 0,
    panY: clamp(state.panY, lo(box.height, state.scale)) + 0,
  };
}

export function pinchState(start, box, p0start, p1start, p0now, p1now) {
  const d0 = Math.hypot(p1start.x - p0start.x, p1start.y - p0start.y);
  const d1 = Math.hypot(p1now.x - p0now.x, p1now.y - p0now.y);
  const ratio = d0 > 0 ? d1 / d0 : 1;
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, start.scale * ratio));
  const m0 = { x: (p0start.x + p1start.x) / 2, y: (p0start.y + p1start.y) / 2 };
  const m1 = { x: (p0now.x + p1now.x) / 2, y: (p0now.y + p1now.y) / 2 };
  const cx = (m0.x - start.panX) / start.scale;
  const cy = (m0.y - start.panY) / start.scale;
  return clampPan({ scale, panX: m1.x - cx * scale, panY: m1.y - cy * scale }, box);
}

export function canvasRectFor(state, box) {
  return { left: state.panX, top: state.panY, width: box.width * state.scale, height: box.height * state.scale };
}

// The largest render DPR (<= baseDpr) that keeps (scale x dpr)^2 within twice the 1x buffer (baseDpr^2).
export function dprFor(scale, baseDpr) {
  return Math.min(baseDpr, (baseDpr * Math.SQRT2) / scale);
}
