// The demo page's boot script (browser only). Reads the play-config block the stager fills,
// classifies the device, reads the store-button flag once, then shows a card or injects the
// Unity loader. Exposes window.chroniclesPlay for the WebGL bridge's .jslib.
import { classify, platform, browserName } from "./detect.js";
import { parseCta, storeTarget, httpsUrl } from "./cta.js";
import { seedString } from "./seed.js";
import { canvasBox } from "./canvas.js";
import { installZoom } from "./gestures.js";
import { cachePolicy } from "./cache.js";
import { openPolicy } from "./links.js";
import { bannerAction, errorHandled } from "./loaderhooks.js";
import { loadCopy } from "./copy.js";
import { createTelemetry, memoryStorage, uuidV4 } from "./telemetry.js";
import { createSignIn, scriptLoader, sha256Hex } from "./signin.js";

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
let unityInstance = null;   // the instance createUnityInstance gave, kept so the sign-in bridge can SendMessage

// The sign-in bridge (signin.js): the public client ids come from signin.json, read once; the provider scripts preload
// on the build path (start() below) and a sign-in opens the #signin-sheet dialog over the game.
const signin = createSignIn({
  readConfig: () => fetch("signin.json", { cache: "no-store" }).then(r => (r.ok ? r.json() : null)),
  loadScript: scriptLoader(document),
  win: window,
  doc: document,
  sheet: document.getElementById("signin-sheet"),
  behind: document.querySelector("main"),
  instance: () => unityInstance,
  sha256Hex,
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: id => clearTimeout(id),
  warn: (...a) => console.warn(...a),
});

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
  signIn: (kind, nonce, requestId, labels) => signin.signIn(kind, nonce, requestId, labels),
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
const gameBox = document.getElementById("game-box");
const fitButton = document.getElementById("fit-button");
const canvas = document.getElementById("unity-canvas");
const footer = document.getElementById("music-line");
const sideways = document.getElementById("sideways");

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
  gameBox.hidden = true;
  footer.hidden = true;   // empty since 2026-11-30 (no music credit line); kept because the canvas box measures its height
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

// The page's copy, in the browser's language (spec 10.2): only that language's table is fetched, English fetches none and
// is every missing line's fallback, and a table that fails or stalls leaves the page in English. <html lang> says which
// language the text is in. Nothing the page shows is drawn before the copy settles, which for English is at once.
let COPY = null;
loadCopy(navigator.language).then(({ lang, copy }) => {
  COPY = copy;
  document.documentElement.lang = lang;
  document.title = COPY.page.title;
  start();
}).catch(e => { console.error("boot failed:", e && e.message ? e.message : String(e)); });

function start() {
  // A phone with WebGL 2 plays the build like everyone else; without it a phone gets the no-WebGL2 card.
  if (kind === "nowebgl2" || (kind === "phone" && !env.webgl2)) {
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
    gameBox.hidden = false;
    fitButton.textContent = COPY.zoom.fit;
    document.getElementById("sideways-line").textContent = COPY.sideways.line;
    footer.classList.add("shown");   // the (empty) footer strip shows only under the build's canvas

    // The box takes the canvas's old size; the canvas sits inside it and zoom resizes and offsets it.
    // At zoom 1 the canvas is exactly the box, so tablets and computers see what they always saw.
    let boxSize = canvasBox(window.innerWidth, window.innerHeight, footer.offsetHeight);
    const applyBox = () => {
      boxSize = canvasBox(window.innerWidth, window.innerHeight, footer.offsetHeight);
      gameBox.style.width = boxSize.width + "px";
      gameBox.style.height = boxSize.height + "px";
    };
    applyBox();
    const baseDpr = () => Math.min(window.devicePixelRatio || 1, 2);
    let unity = null;   // the Unity instance, once created; its Module.devicePixelRatio sets the render DPR
    const zoom = installZoom({
      box: gameBox, canvas, fitButton,
      size: () => boxSize,
      baseDpr,
      setDpr: d => { if (unity && unity.Module) unity.Module.devicePixelRatio = d; },
    });
    // A phone held sideways gets the "turn upright" overlay. Any rotation resets the zoom to Fit
    // (the pan means nothing in the other shape), then the box is recomputed for the new window.
    const isLandscape = () => window.innerWidth > window.innerHeight;
    let landscape = isLandscape();
    const showSideways = () => { sideways.hidden = !(kind === "phone" && landscape); };
    showSideways();
    const fit = () => {
      applyBox();
      const now = isLandscape();
      if (now !== landscape) { landscape = now; zoom.reset(); showSideways(); } else zoom.resize();
    };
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
      devicePixelRatio: baseDpr(),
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

    // Sign-in's config and provider scripts load in the background beside the build (only when signin.json names a
    // client id), so a sign-in later opens its sheet with the provider ready.
    signin.preload().catch(() => {});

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
            .then(u => { unity = u; unityInstance = u; zoom.resize(); hideLoading(); })
            .catch(e => { fail(); console.error(e && e.message ? e.message : String(e)); });
        } catch (e) { fail(); console.error(e && e.message ? e.message : String(e)); }
      };
      s.onerror = fail;
      document.head.append(s);
    });
  }
}
