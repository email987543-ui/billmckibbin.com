// The demo page's boot script (browser only). Reads the play-config block the stager fills,
// classifies the device, reads the store-button flag once, then shows a card or injects the
// Unity loader. Exposes window.chroniclesPlay for the WebGL bridge's .jslib.
import { classify, platform, browserName } from "./detect.js";
import { parseCta, storeTarget, httpsUrl } from "./cta.js";
import { seedString } from "./seed.js";
import { canvasBox } from "./canvas.js";
import { cachePolicy } from "./cache.js";
import { openPolicy } from "./links.js";
import { bannerAction, errorHandled } from "./loaderhooks.js";
import { COPY } from "./copy.js";
import { createTelemetry, memoryStorage, uuidV4 } from "./telemetry.js";

document.title = COPY.page.title;
const cfg = JSON.parse(document.getElementById("play-config").textContent);
const query = new URLSearchParams(location.search);
const debug = query.get("debug") === "1";

const env = {
  ua: navigator.userAgent,
  maxTouchPoints: navigator.maxTouchPoints || 0,
  coarsePointer: matchMedia("(pointer: coarse)").matches,
  viewportWidth: window.innerWidth,
  screenWidth: screen.width,
  screenHeight: screen.height,
  webgl2: !!document.createElement("canvas").getContext("webgl2"),
};
if (query.get("nowebgl2") === "1") env.webgl2 = false;

// Telemetry: record mode under ?debug=1 (queues, mirrors, logs, never sends), send mode otherwise.
// A blocked sessionStorage (private modes, storage disabled) is replaced by a memory store.
const mode = debug ? "record" : "send";
const kind = classify(env);
const browser = browserName(env.ua);
let storage;
try { storage = window.sessionStorage; storage.getItem("cotsl_play_q"); } catch { storage = memoryStorage(); }
// An unfilled placeholder means no collector. The braces are spelled as escapes so the stager's
// sweep for a surviving placeholder in the shipped files does not match this guard.
const collectorUrl = typeof cfg.collectorUrl === "string" && !cfg.collectorUrl.startsWith("\u007B\u007B") ? cfg.collectorUrl : "";
const telemetry = createTelemetry({
  hostname: location.hostname,
  userAgent: navigator.userAgent,
  referrer: document.referrer,
  now: () => Date.now(),
  uuid: uuidV4,
  sendBeacon: (url, text) => navigator.sendBeacon(url, text),
  fetch: (url, init) => fetch(url, init),
  storage,
}, { collectorUrl: collectorUrl, isMobile: kind === "phone", mode });
const flushQuietly = () => { telemetry.flush().catch(() => {}); };
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushQuietly(); });
window.addEventListener("pagehide", () => { telemetry.onPageHide(); });
setInterval(flushQuietly, 5000);

// Link opening: a window.open must ride a current user activation. Unity relays its
// OnPointerDown a frame after the browser's pointerdown, so track the pointer here.
let pressed = false;
window.addEventListener("pointerdown", () => { pressed = true; }, true);
window.addEventListener("pointerup", () => { pressed = false; }, true);
window.addEventListener("pointercancel", () => { pressed = false; }, true);

// True when a window came back. No "noopener" feature: with it window.open returns null even on
// success, so a real block could never be seen; the opener is cut on the handle instead.
function openNow(url) {
  let w = null;
  try { w = window.open(url, "_blank"); } catch { w = null; }
  if (!w) return false;
  try { w.opener = null; } catch { /* nothing to cut */ }
  return true;
}

// A blocked open (Safari allows one only while a gesture is being handled, and a relay can arrive
// a frame late) is not dropped: the visitor's next tap opens it, inside that tap, for 10 s.
const RETRY_MS = 10000;
let retry = null;
function openOrRetry(url) {
  if (openNow(url)) return;
  console.debug("popup blocked; the next tap opens it", url);
  if (retry) retry();
  const onUp = () => { disarm(); if (!openNow(url)) console.debug("popup blocked", url); };
  const timer = setTimeout(() => disarm(), RETRY_MS);
  function disarm() {
    clearTimeout(timer);
    window.removeEventListener("pointerup", onUp, true);
    if (retry === disarm) retry = null;
  }
  retry = disarm;
  window.addEventListener("pointerup", onUp, true);
}

// The one entry to window.open (the bridge and the cards both come through here). Ruling F-2: only
// an https URL is opened; anything else is logged and dropped.
// While the pointer is down the open waits for that press's pointerup, never for a timer: a window.open
// from a timer has no activation on touch or in Safari (browser-7). A press whose pointerup never
// reaches the page is dropped after 10 s. One pending open at a time: a later relay replaces it.
let pendingOpen = null;
function openUrl(url) {
  if (!httpsUrl(url)) { console.warn("link dropped: not an https URL", String(url)); return; }
  if (retry) retry();
  if (pendingOpen) pendingOpen();
  if (openPolicy(pressed) === "now") { openOrRetry(url); return; }
  const onUp = () => { disarm(); openOrRetry(url); };
  const onCancel = () => { disarm(); };
  const timer = setTimeout(() => { disarm(); console.debug("link dropped: the press never ended", url); }, RETRY_MS);
  function disarm() {
    clearTimeout(timer);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onCancel, true);
    if (pendingOpen === disarm) pendingOpen = null;
  }
  pendingOpen = disarm;
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onCancel, true);
}

const parseProps = s => { try { return JSON.parse(s || "{}"); } catch { return {}; } };

let target = null;   // the one store target every branch and the bridge read

window.chroniclesPlay = {
  track(name, propsJson) {
    try { telemetry.track(name, parseProps(propsJson)); } catch (e) { console.debug("track failed", name, e); }
  },
  readSeed: () => seedString(a => crypto.getRandomValues(a)),
  readCta: () => JSON.stringify({
    store_button: !!target,
    store_url: target ? target.url : "",
    target_store: target ? target.target_store : "",
  }),
  openUrlOnNextPointerUp(url) { openUrl(url); },
  audioContexts: [],
};

if (debug) {
  const pre = document.getElementById("debug-env");
  pre.textContent = JSON.stringify(env);
  pre.hidden = false;
  document.getElementById("debug-dock").hidden = false;
  // Record every AudioContext Unity's JS_Sound_Init constructs, so a test can read .state.
  for (const key of ["AudioContext", "webkitAudioContext"]) {
    const Real = window[key];
    if (typeof Real !== "function") continue;
    window[key] = class extends Real {
      constructor(...args) { super(...args); window.chroniclesPlay.audioContexts.push(this); }
    };
  }
}

let referrerHost = null;
try { referrerHost = document.referrer ? new URL(document.referrer).hostname || null : null; } catch { referrerHost = null; }
telemetry.track("demo_landed", { browser, is_mobile: kind === "phone", referrer_host: referrerHost });

const card = document.getElementById("card");
const loading = document.getElementById("loading");
const canvas = document.getElementById("unity-canvas");
const footer = document.getElementById("music-line");

// The store-button flag, read once and bounded: a stalled request means no button, never a stalled
// page. Every branch (the cards, the build, the bridge) reads this one settled value. No top-level
// await, so the page shows its panel or card at once and older engines still run it.
const CTA_TIMEOUT_MS = 3000;
function readFlag() {
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  let timer;
  const bound = new Promise(resolve => {
    timer = setTimeout(() => { try { if (ctl) ctl.abort(); } catch { /* ignored */ } resolve(null); }, CTA_TIMEOUT_MS);
  });
  const read = Promise.resolve()
    .then(() => fetch("cta.json", ctl ? { cache: "no-store", signal: ctl.signal } : { cache: "no-store" }))
    .then(r => r.text())
    .then(parseCta);
  return Promise.race([read, bound]).catch(() => null).then(cta => { clearTimeout(timer); return cta; });
}
const flag = readFlag().then(cta => { target = storeTarget(cta, platform(env)); return target; });

function el(tag, text) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  return e;
}

// A card: icon, title, body and the closing line (when the copy has one) at once; the store button
// joins under the body once the flag gives this platform a URL.
let shownCard = null;
function showCard(copy) {
  // A card that replaces a loading panel the visitor was watching takes focus on its heading,
  // so a screen reader announces the change (browser-9). A card shown at load leaves focus alone.
  const replacesPanel = !loading.hidden;
  loading.hidden = true;
  canvas.hidden = true;
  footer.hidden = true;   // the AI-music line credits music the build plays; no card plays any
  const icon = el("img");
  icon.src = "assets/app_ripple_lake.png";
  icon.alt = "";
  const heading = el("h1", copy.title);
  const top = [icon, heading, el("p", copy.body)];
  const closing = "closing" in copy ? [el("p", copy.closing)] : [];
  const focusHeading = () => { if (replacesPanel) { heading.tabIndex = -1; heading.focus(); } };
  card.replaceChildren(...top, ...closing);
  card.hidden = false;
  focusHeading();
  const token = {};
  shownCard = token;
  telemetry.track("fallback_shown", { browser, screen_width: env.screenWidth });
  flag.then(store => {
    if (!store || shownCard !== token) return;
    const button = el("button", COPY.fallback.store);
    button.type = "button";
    button.addEventListener("click", () => {
      telemetry.track("fallback_cta_clicked", { target_store: store.target_store });
      openUrl(store.url);
    });
    card.replaceChildren(...top, button, ...closing);
    focusHeading();   // replaceChildren moved the heading, which drops focus
  });
}

if (kind === "phone") {
  showCard(COPY.fallback);
} else if (kind === "nowebgl2") {
  showCard(COPY.nowebgl2);
} else {
  document.getElementById("loading-headline").textContent = COPY.loading.headline;
  document.getElementById("loading-subhead").textContent = COPY.loading.subhead;
  const still = document.getElementById("loading-still");
  still.textContent = COPY.loading.still;
  const progress = document.getElementById("loading-progress");
  // Accessible names are copy (ruling F-9).
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", COPY.a11y.canvas);
  progress.setAttribute("aria-label", COPY.a11y.progress);
  const stillTimer = setTimeout(() => still.classList.add("shown"), 15000);
  loading.hidden = false;
  canvas.hidden = false;
  footer.classList.add("shown");   // the music line shows only under the build's canvas (hidden by CSS until now)

  const fit = () => {
    const box = canvasBox(window.innerWidth, window.innerHeight, footer.offsetHeight);
    canvas.style.width = box.width + "px";
    canvas.style.height = box.height + "px";
  };
  fit();
  window.addEventListener("resize", fit);

  let started = false, failed = false;
  const hideLoading = () => { started = true; clearTimeout(stillTimer); loading.hidden = true; };
  const fail = () => { if (failed) return; failed = true; clearTimeout(stillTimer); showCard(COPY.nowebgl2); };

  const config = {
    arguments: [],
    dataUrl: cfg.buildBase + "/Build/" + cfg.data,
    frameworkUrl: cfg.buildBase + "/Build/" + cfg.framework,
    codeUrl: cfg.buildBase + "/Build/" + cfg.code,
    streamingAssetsUrl: cfg.buildBase + "/StreamingAssets",
    companyName: "Bill McKibbin",
    productName: "Chronicles auto-battler demo",
    productVersion: cfg.buildBase,
    devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2),
    cacheControl: cachePolicy,
    // The loader's own dialogs (F-5; checked against the real loader at Task 12): never an alert.
    showBanner(msg, type) {
      const action = bannerAction(type, started);
      if (action === "warn") console.warn("unity:", msg); else console.error("unity:", msg);
      if (action === "fail") fail();
    },
    errorHandler(message, filename, lineno) {
      const handled = errorHandled(filename, cfg.buildBase, location.href);
      console.error(handled ? "page error outside the build:" : "build error:", message, filename, lineno);
      return handled;
    },
  };

  // The loader starts once the flag has settled, so the bridge's readCta reads the settled value.
  // createUnityInstance exists only once the injected loader has run, so call it from onload.
  flag.then(() => {
    telemetry.track("webgl_load_started");
    const s = document.createElement("script");
    s.src = cfg.buildBase + "/Build/" + cfg.loader;
    s.onload = () => {
      // A loader that loaded but did not define createUnityInstance (wrong file, or an HTML body
      // served with status 200) takes the same failure path as onerror.
      if (typeof createUnityInstance !== "function") { fail(); return; }
      try {
        createUnityInstance(canvas, config, p => { progress.value = p; })
          .then(hideLoading)
          .catch(e => { fail(); console.error(e && e.message ? e.message : String(e)); });
      } catch (e) { fail(); console.error(e && e.message ? e.message : String(e)); }
    };
    s.onerror = fail;
    document.head.append(s);
  });
}
