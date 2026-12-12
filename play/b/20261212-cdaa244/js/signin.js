// The website's sign-in bridge (store plan 1, Task 14) and its sheet (store plan 3, Task 14). The game asks through
// ChroniclesSignIn.jslib → window.chroniclesPlay.signIn(kind, nonce, requestId, labels); this module opens a small sheet
// over the game with that provider's own button, fetches an ID token from Apple or Google for that nonce and answers
// the game's ChroniclesSignIn object through the Unity instance's SendMessage. It only fetches a token: the server
// verifies it. Pure ES module: every browser dependency arrives through `env`, so the Node tests drive it with fakes;
// boot.js passes the real ones.
//
// Why a sheet (plan 3 ruling A5): Google One Tap alone shows nothing to a browser that is signed out of Google, so the
// sheet carries Google's own rendered button; and Safari blocks a popup that is not opened inside a real click, so
// Apple's popup is opened by the sheet's own button, synchronously in its click handler, after AppleID.auth.init has
// already run (init needs the nonce's hash, which is async, so it runs while the sheet opens).
//
// Nonce rule (server/Chronicles.Server.Core/Identity/IdentityNonce.cs): the game hands over a raw nonce and the server
// receives that raw value. Apple is handed SHA-256(raw) as lower-case hex, so its token's claim is the hash; Google is
// handed the raw nonce. The answer always carries the raw nonce.
//
// The client ids are public identifiers read from signin.json beside the page. An empty id means that kind is
// unavailable; Task 18 fills them. The two kinds are handled alike: neither is tried first or preferred here.
//
// The sheet's words are the game's (labels: {title, cancel, locale, apple} from Loc). The page adds no English of its own:
// with no labels the sheet has no title and Cancel is the close glyph.

export const PROVIDER_SCRIPTS = Object.freeze({
  apple: "https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js",
  google: "https://accounts.google.com/gsi/client",
});

// A sheet that never reports back (a visitor who walks away, a popup the browser quietly drops) would leave the game
// waiting for ever, and the game refuses a second sign-in while one is pending. After this long the request is
// answered as cancelled and the sheet closes.
export const ANSWER_TIMEOUT_MS = 5 * 60 * 1000;

// Both providers' buttons are this size (Google's rendered width; Apple's button and the mark Apple draws in it).
export const BUTTON_WIDTH = 280;
export const BUTTON_HEIGHT = 44;

const RECEIVER = "ChroniclesSignIn";
const METHOD = "OnResult";
const APPLE_CANCEL_ERRORS = new Set(["popup_closed_by_user", "user_cancelled_authorize"]);
const CLOSE_GLYPH = "×";
const TITLE_ID = "signin-sheet-title";

// SHA-256 of the text's UTF-8 bytes as lower-case hex: the server's Sha256Text.Hex. Needs a secure context (https).
export async function sha256Hex(text) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

// Loads a script once per URL; a failed load is forgotten so the next attempt tries again.
export function scriptLoader(doc) {
  const loads = new Map();
  return url => {
    if (!loads.has(url)) {
      const p = new Promise((resolve, reject) => {
        const s = doc.createElement("script");
        s.src = url;
        s.async = true;
        s.onload = () => resolve();
        s.onerror = () => reject(new Error("could not load " + url));
        doc.head.append(s);
      });
      loads.set(url, p);
      p.catch(() => { if (loads.get(url) === p) loads.delete(url); });
    }
    return loads.get(url);
  };
}

const text = v => (typeof v === "string" ? v : "");

// The client ids a kind needs, or null when that kind is not configured.
function idsFor(kind, config) {
  if (!config || typeof config !== "object") return null;
  if (kind === "google") {
    const clientId = text(config.google_client_id);
    return clientId ? { clientId } : null;
  }
  if (kind === "apple") {
    const servicesId = text(config.apple_services_id), redirectUri = text(config.apple_redirect_uri);
    return servicesId && redirectUri ? { servicesId, redirectUri } : null;
  }
  return null;
}

// The game's labels, as WebGLSignInProvider sends them (a JSON string), or an object. Anything unreadable is no labels.
function readLabels(labels) {
  let o = labels;
  if (typeof o === "string") { try { o = JSON.parse(o); } catch { o = null; } }
  if (!o || typeof o !== "object") o = {};
  return { title: text(o.title), cancel: text(o.cancel), locale: text(o.locale), apple: text(o.apple) };
}

// env: { readConfig: () => Promise<object|null>, loadScript: url => Promise, win (where the provider scripts install
//        google / AppleID), doc (creates the sheet's elements), sheet (the #signin-sheet container), behind (the page
//        under the sheet: inert while it is open, so Tab and a screen reader stay in the dialog; may be null),
//        instance: () => Unity instance or null, sha256Hex, setTimeout, clearTimeout, warn }
export function createSignIn(env) {
  // signin.json, read once and kept. A read that fails or finds nothing is not kept, so a later sign-in reads again.
  let configRead = null;
  function config() {
    if (!configRead) {
      const p = Promise.resolve().then(() => env.readConfig()).catch(() => null);
      configRead = p;
      p.then(c => { if (!c && configRead === p) configRead = null; });
    }
    return configRead;
  }

  // At boot: when signin.json names a client id, that provider's script loads in the background, so a sign-in later
  // opens its sheet at once. Quiet: a failed load is retried by the sign-in that needs it.
  async function preload() {
    const c = await config();
    const loads = [];
    for (const kind of ["apple", "google"]) if (idsFor(kind, c)) loads.push(env.loadScript(PROVIDER_SCRIPTS[kind]));
    await Promise.all(loads.map(p => p.catch(e => env.warn("sign-in preload failed", e && e.message ? e.message : String(e)))));
  }

  // The open sheet's request, so a new one (or a stale one) can close it.
  let open = null;

  function el(tag, cls) {
    const e = env.doc.createElement(tag);
    if (cls) e.className = cls;
    return e;
  }

  // Opens the sheet for one request: the title (when the game gave one), the provider's slot and Cancel. Returns the
  // slot the provider's button goes in.
  function openSheet(kind, labels, request) {
    if (open && open !== request) open.cancel();
    open = request;
    const sheet = env.sheet;
    request.returnFocus = env.doc.activeElement || null;
    const panel = el("div", "signin-panel");
    const parts = [];
    if (labels.title) {
      const title = el("h2", "signin-title");
      title.id = TITLE_ID;
      title.textContent = labels.title;
      parts.push(title);
      sheet.setAttribute("aria-labelledby", TITLE_ID);
    } else sheet.removeAttribute("aria-labelledby");
    const providers = el("div", "signin-providers");
    let slot;
    if (kind === "apple") {
      // The page's own button, so its click is the page's to handle (signIn inside the click), named by the game's
      // signin.apple. Apple draws its own mark into the #appleid-signin element inside it. That element is inert and
      // takes no pointer events (see index.html): it stays visible, but Apple's own control in it never takes focus, is
      // never read out and never gets the click, so there is one control and one popup.
      slot = el("button", "signin-apple");
      slot.type = "button";
      slot.disabled = true;
      if (labels.apple) slot.setAttribute("aria-label", labels.apple);
      const mark = el("div", "signin-apple-mark");
      mark.id = "appleid-signin";
      mark.inert = true;
      for (const [k, v] of [["data-color", "black"], ["data-border", "false"], ["data-type", "sign-in"],
        ["data-width", String(BUTTON_WIDTH)], ["data-height", String(BUTTON_HEIGHT)]]) mark.setAttribute(k, v);
      slot.append(mark);
      request.appleMark = mark;
    } else {
      slot = el("div", "signin-google");
    }
    providers.append(slot);
    const cancel = el("button", "signin-cancel");
    cancel.type = "button";
    cancel.textContent = labels.cancel || CLOSE_GLYPH;
    if (labels.cancel) cancel.setAttribute("aria-label", labels.cancel);
    cancel.addEventListener("click", () => request.cancel());
    request.cancelButton = cancel;
    parts.push(providers, cancel);
    panel.append(...parts);
    sheet.replaceChildren(panel);
    sheet.hidden = false;
    if (env.behind) env.behind.inert = true;
    // Escape cancels wherever focus is (the body after a click outside, or a provider's frame handing focus back), so
    // it is heard on the document, in the capture phase, only while this sheet is open.
    request.onKey = ev => {
      if (ev.key !== "Escape" || open !== request) return;
      if (typeof ev.preventDefault === "function") ev.preventDefault();
      request.cancel();
    };
    env.doc.addEventListener("keydown", request.onKey, true);
    try { cancel.focus(); } catch { /* focus is a courtesy */ }
    return slot;
  }

  function closeSheet(request) {
    if (open !== request) return;
    open = null;
    if (request.onKey) env.doc.removeEventListener("keydown", request.onKey, true);
    env.sheet.replaceChildren();
    env.sheet.hidden = true;
    if (env.behind) env.behind.inert = false;   // before focus goes back: an inert element takes no focus
    const back = request.returnFocus;
    if (back && typeof back.focus === "function") { try { back.focus(); } catch { /* the element may be gone */ } }
  }

  // Google: its own rendered button, initialised with the raw nonce. Its callback brings the credential.
  async function google(ids, nonce, labels, request) {
    const slot = openSheet("google", labels, request);
    await env.loadScript(PROVIDER_SCRIPTS.google);
    if (request.done) return;
    const api = env.win.google && env.win.google.accounts && env.win.google.accounts.id;
    if (!api || typeof api.initialize !== "function" || typeof api.renderButton !== "function") throw new Error("Google sign-in did not load");
    api.initialize({
      client_id: ids.clientId,
      nonce,
      callback: response => {
        const token = response && text(response.credential);
        request.settle(token ? "succeeded" : "failed", token);
      },
    });
    const options = { type: "standard", size: "large", width: BUTTON_WIDTH };
    if (labels.locale) options.locale = labels.locale;
    api.renderButton(slot, options);
  }

  // Apple: init (with SHA-256 of the raw nonce, the popup flow, no scope: the game asks for no name and no email) runs
  // while the sheet opens; only then is the button enabled. Its click calls AppleID.auth.signIn() before anything else.
  async function apple(ids, nonce, requestId, labels, request) {
    const button = openSheet("apple", labels, request);
    await env.loadScript(PROVIDER_SCRIPTS.apple);
    if (request.done) return;
    const api = env.win.AppleID && env.win.AppleID.auth;
    if (!api || typeof api.init !== "function" || typeof api.signIn !== "function") throw new Error("Sign in with Apple did not load");
    const hashed = await env.sha256Hex(nonce);
    if (request.done) return;
    api.init({ clientId: ids.servicesId, redirectURI: ids.redirectUri, state: requestId, nonce: hashed, usePopup: true });
    // Apple draws its mark into #appleid-signin; renderButton redraws it for an element added after the script loaded.
    if (typeof api.renderButton === "function") { try { api.renderButton(); } catch { /* the button still works */ } }
    // Nothing drawn (yet): the game's label is the button's face. A mark Apple draws later hides it (index.html).
    const mark = request.appleMark;
    if (labels.apple && mark && mark.children && mark.children.length === 0) {
      const face = env.doc.createElement("span");
      face.className = "signin-apple-text";
      face.textContent = labels.apple;
      button.append(face);
    }
    let used = false;
    button.addEventListener("click", () => {
      if (used || button.disabled || request.done) return;
      used = true;
      let pending;
      try {
        pending = api.signIn();   // first, synchronously: Safari opens the popup only inside the click
      } catch (e) {
        request.settle("failed");
        return;
      }
      // Focus to Cancel first: disabling the focused button would drop focus to the page behind.
      try { if (request.cancelButton) request.cancelButton.focus(); } catch { /* focus is a courtesy */ }
      button.disabled = true;
      Promise.resolve(pending).then(response => {
        const token = response && response.authorization && text(response.authorization.id_token);
        request.settle(token ? "succeeded" : "failed", token);
      }, e => {
        request.settle(e && APPLE_CANCEL_ERRORS.has(e.error) ? "cancelled" : "failed");
      });
    });
    button.disabled = false;
  }

  // Closes whatever Google still has open for a request that is over (its popup or prompt), when its API offers that.
  function cancelGoogle() {
    try {
      const api = env.win.google && env.win.google.accounts && env.win.google.accounts.id;
      if (api && typeof api.cancel === "function") api.cancel();
    } catch { /* nothing left to close */ }
  }

  // Answers the game once per request. With no Unity instance there is no one to answer, so it returns false at once
  // (synchronously, so ChroniclesSignIn.jslib reports "no page" and the game answers Unavailable itself) and does no
  // work. Otherwise it returns a promise that resolves once the request is answered: by the provider, by Cancel or by
  // the bound. Every answer closes the sheet.
  function signIn(kind, nonce, requestId, labels) {
    if (!env.instance()) return false;
    kind = text(kind); nonce = text(nonce); requestId = text(requestId);
    const words = readLabels(labels);
    let finished;
    const answered = new Promise(resolve => { finished = resolve; });
    const request = { done: false, returnFocus: null, settle, cancel: () => settle("cancelled") };
    // Armed before anything async, so a stalled signin.json read or provider step is bounded too.
    const timer = env.setTimeout(() => settle("cancelled"), ANSWER_TIMEOUT_MS);
    function settle(status, idToken) {
      if (request.done) return;
      request.done = true;
      env.clearTimeout(timer);
      closeSheet(request);
      if (kind === "google") cancelGoogle();
      const unity = env.instance();
      if (unity) {
        try {
          unity.SendMessage(RECEIVER, METHOD, JSON.stringify({ requestId, status, kind, idToken: status === "succeeded" ? idToken : "", nonce }));
        } catch (e) { env.warn("sign-in answer failed", e && e.message ? e.message : String(e)); }
      }
      finished();
    }
    fetchToken(kind, nonce, requestId, words, request).catch(e => {
      env.warn("sign-in failed", kind, e && e.message ? e.message : String(e));
      settle("failed");
    });
    return answered;
  }

  // Reads the client ids, then opens the kind's sheet. Every outcome goes through settle; a throw is a failure. An
  // unconfigured kind answers unavailable without a sheet.
  async function fetchToken(kind, nonce, requestId, labels, request) {
    const ids = idsFor(kind, await config());
    if (request.done) return;
    if (!ids || !nonce) { request.settle(ids ? "failed" : "unavailable"); return; }
    if (kind === "apple") await apple(ids, nonce, requestId, labels, request);
    else await google(ids, nonce, labels, request);
  }

  return { signIn, preload };
}
