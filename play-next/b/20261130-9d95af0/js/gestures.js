// Two-finger pinch zoom and pan for the clipped game box (browser; tested under a fake DOM).
// One finger always reaches the canvas untouched. On the second finger the page takes over: the
// first finger gets a synthetic touchcancel (Unity listens to touch and mouse events, no pointer
// events), every touch event is swallowed until the last finger lifts, the pinch previews as a CSS
// transform, and the last lift commits the real canvas size, offset and render DPR.
import { fitState, pinchState, clampPan, canvasRectFor, dprFor } from "./zoom.js";

export const FIT_MS = 200;

// The abort the game gets for the finger it had: a touchmove to a bounded place, then a touchcancel
// there. Unity treats a cancel as a release at the finger's last place, so where that place is matters:
//  - a finger that was dragging (moved more than DRAG_PX) goes back to where it started: a slider or
//    scroll area snaps back to where the drag began, and a unit being dragged is not dropped on the board
//    (released anywhere near the board Unity drops it on the nearest hex, seen in Chrome; released at
//    its own start it counts as a tap, which opens the unit's card, a popup that changes nothing and
//    closes on a tap outside);
//  - a finger that was only pressing (a button or card under it) goes just outside the box, so the press
//    is aborted and a pinch that starts on READY does not press it.
// Both moves are bounded by what the finger travelled or its distance to the nearest box edge, never
// thousands of px. Plain events with plain touch objects: iOS Safari has no Touch constructor.
export const EXIT_GAP = 4;
export const DRAG_PX = 10;
export function exitPoint(x, y, rect, gap = EXIT_GAP) {
  const right = rect.left + rect.width, bottom = rect.top + rect.height;
  const d = [x - rect.left, right - x, y - rect.top, bottom - y];
  const m = Math.min(...d);
  if (m === d[0]) return { x: rect.left - gap, y };
  if (m === d[1]) return { x: right + gap, y };
  if (m === d[2]) return { x, y: rect.top - gap };
  return { x, y: bottom + gap };
}
export function abortPoint(touch, start, rect) {
  const dragged = start && Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > DRAG_PX;
  return dragged ? { x: start.x, y: start.y } : exitPoint(touch.clientX, touch.clientY, rect);
}
function plainTouch(touch, x, y) {
  return { identifier: touch.identifier, target: touch.target, clientX: x, clientY: y, pageX: x, pageY: y,
    screenX: x, screenY: y, force: touch.force ?? 0, radiusX: touch.radiusX ?? 1, radiusY: touch.radiusY ?? 1, rotationAngle: 0 };
}
function plainEvent(type, touches, changed) {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "touches", { value: touches });
  Object.defineProperty(ev, "targetTouches", { value: touches });
  Object.defineProperty(ev, "changedTouches", { value: changed });
  return ev;
}
function defaultMove(touch, p) { const t = plainTouch(touch, p.x, p.y); return plainEvent("touchmove", [t], [t]); }
function defaultCancel(touch, p) { const t = plainTouch(touch, p.x, p.y); return plainEvent("touchcancel", [], [t]); }

// opts: box, canvas, fitButton (elements); size() -> {width, height} of the box in CSS px;
// baseDpr() -> the 1x render DPR; setDpr(d); onApply(rect, state); now(); raf(fn); makeMove(touch), makeCancel(touch).
export function installZoom(opts) {
  const { box, canvas, fitButton } = opts;
  const size = opts.size || (() => ({ width: box.clientWidth, height: box.clientHeight }));
  const baseDpr = opts.baseDpr || (() => 1);
  const setDpr = opts.setDpr || (() => {});
  const onApply = opts.onApply || (() => {});
  const now = opts.now || (() => Date.now());
  const raf = opts.raf || (fn => requestAnimationFrame(fn));
  const makeCancel = opts.makeCancel || defaultCancel;
  const makeMove = opts.makeMove || defaultMove;
  const doc = opts.doc || (typeof document !== "undefined" ? document : null);

  let committed = fitState();   // what the canvas CSS currently shows
  let cur = fitState();         // the previewed (logical) state
  let passed = null;            // the one Touch let through to the canvas, until it ends
  let passedStart = null;       // where that finger went down
  let owned = false;            // the page owns the touch sequence
  let pinch = null;             // {ids, start, p0, p1, boxLeft, boxTop}
  let anim = 0;                 // animation token
  let dispatching = false;

  function preview(state) {
    cur = state;
    const k = state.scale / committed.scale;
    canvas.style.transformOrigin = "0 0";
    canvas.style.transform = `translate(${state.panX - committed.panX}px, ${state.panY - committed.panY}px) scale(${k})`;
  }
  function commit(state) {
    const box0 = size();
    state = clampPan(state, box0);
    committed = state; cur = state;
    setDpr(dprFor(state.scale, baseDpr()));   // the DPR first, then the size (Unity re-reads it on the size change)
    const rect = canvasRectFor(state, box0);
    canvas.style.transform = "";
    canvas.style.left = rect.left + "px"; canvas.style.top = rect.top + "px";
    canvas.style.width = rect.width + "px"; canvas.style.height = rect.height + "px";
    fitButton.hidden = state.scale <= 1;
    onApply(rect, state);
  }

  const swallow = e => { e.stopPropagation(); if (e.cancelable !== false) e.preventDefault(); };
  const byId = (touches, id) => { for (let i = 0; i < touches.length; i++) if (touches[i].identifier === id) return touches[i]; return null; };
  const point = (t, p) => ({ x: t.clientX - p.boxLeft, y: t.clientY - p.boxTop });

  function startPinch(touches) {
    anim++;   // a finger cancels a running fit animation; it continues from the previewed state
    const r = box.getBoundingClientRect();
    const a = touches[0], b = touches[1];
    pinch = { ids: [a.identifier, b.identifier], start: cur, boxLeft: r.left, boxTop: r.top, c0: { x: a.clientX, y: a.clientY }, c1: { x: b.clientX, y: b.clientY } };
    pinch.p0 = point(a, pinch); pinch.p1 = point(b, pinch);
  }

  // Drop a gesture the page owns without its final lift: commit where the preview got to.
  function abandon() {
    if (!owned) return;
    owned = false; pinch = null; passed = null;
    commit(cur);
  }

  function onTouchStart(e) {
    if (dispatching) return;
    const touches = e.touches;
    if (owned && touches.length === 1) abandon();   // the lifts of the old gesture never came (app switch, system gesture): it is stale
    if (!owned) {
      if (touches.length < 2) {   // one finger: the game's
        if (touches.length === 1) { passed = touches[0]; passedStart = { x: passed.clientX, y: passed.clientY }; }
        return;
      }
      owned = true;
      if (passed) {
        const t = byId(touches, passed.identifier) || passed;
        passed = null;
        dispatching = true;
        try { const p = abortPoint(t, passedStart, box.getBoundingClientRect()); canvas.dispatchEvent(makeMove(t, p)); canvas.dispatchEvent(makeCancel(t, p)); } finally { dispatching = false; }
      }
    }
    swallow(e);
    if (!pinch && touches.length >= 2) startPinch(touches);
  }

  function onTouchMove(e) {
    if (dispatching) return;
    if (!owned) { if (passed) passed = byId(e.touches, passed.identifier) || passed; return; }
    swallow(e);
    if (!pinch) return;
    const a = byId(e.touches, pinch.ids[0]), b = byId(e.touches, pinch.ids[1]);
    if (!a || !b) return;
    preview(pinchState(pinch.start, size(), pinch.p0, pinch.p1, point(a, pinch), point(b, pinch)));
  }

  function onTouchEnd(e) {
    if (dispatching) return;
    const n = e.touches.length;
    if (!owned) { if (n === 0) passed = null; return; }
    swallow(e);
    if (pinch && n < 2) pinch = null;   // frozen at the previewed state until every finger lifts
    if (n === 0) { owned = false; pinch = null; passed = null; commit(cur); }
  }

  const opt = { capture: true, passive: false };
  const noDefault = e => { if (e.cancelable !== false) e.preventDefault(); };
  box.addEventListener("touchstart", onTouchStart, opt);
  box.addEventListener("touchmove", onTouchMove, opt);
  box.addEventListener("touchend", onTouchEnd, opt);
  box.addEventListener("touchcancel", onTouchEnd, opt);
  box.addEventListener("gesturestart", noDefault, opt);
  box.addEventListener("gesturechange", noDefault, opt);
  box.addEventListener("dblclick", noDefault, opt);
  const onFitClick = () => fit();
  fitButton.addEventListener("click", onFitClick);
  const onVisibility = () => abandon();
  if (doc) doc.addEventListener("visibilitychange", onVisibility);

  function fit() {
    const token = ++anim;
    const from = cur, t0 = now();
    const lerp = (a, b, t) => a + (b - a) * t;
    const step = () => {
      if (token !== anim) return;
      const t = Math.min(1, (now() - t0) / FIT_MS);
      if (t >= 1) { commit(fitState()); return; }
      const e = t * (2 - t);   // ease out
      preview({ scale: lerp(from.scale, 1, e), panX: lerp(from.panX, 0, e), panY: lerp(from.panY, 0, e) });
      raf(step);
    };
    if (from.scale === 1) { commit(fitState()); return; }
    raf(step);
  }

  commit(fitState());

  return {
    state: () => ({ ...cur }),
    fit,
    // The box changed size (window resize, address bar): re-clamp the pan and re-apply.
    // Mid-gesture (fingers down) nothing is committed: the pinch origin follows the box and the lift commits.
    resize() {
      anim++;
      if (owned) {
        const box0 = size();
        cur = clampPan(cur, box0);
        if (pinch) {
          const r = box.getBoundingClientRect();
          pinch.boxLeft = r.left; pinch.boxTop = r.top;
          pinch.start = clampPan(pinch.start, box0);
          pinch.p0 = point({ clientX: pinch.c0.x, clientY: pinch.c0.y }, pinch);
          pinch.p1 = point({ clientX: pinch.c1.x, clientY: pinch.c1.y }, pinch);
        }
        return;
      }
      commit(cur);
    },
    // Back to Fit at once (rotation).
    reset() { anim++; pinch = null; commit(fitState()); },
    destroy() {
      anim++;
      box.removeEventListener("touchstart", onTouchStart, opt);
      box.removeEventListener("touchmove", onTouchMove, opt);
      box.removeEventListener("touchend", onTouchEnd, opt);
      box.removeEventListener("touchcancel", onTouchEnd, opt);
      box.removeEventListener("gesturestart", noDefault, opt);
      box.removeEventListener("gesturechange", noDefault, opt);
      box.removeEventListener("dblclick", noDefault, opt);
      fitButton.removeEventListener("click", onFitClick);
      if (doc) doc.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
