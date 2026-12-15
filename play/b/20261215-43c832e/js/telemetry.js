// The demo's first-party telemetry client. Pure ES module: every browser dependency arrives
// through `env`, so the Node tests drive it with fakes. The collector Worker imports
// SESSION_ID_RE and EVENTS from here.
import { browserName } from "./detect.js";

export const EVENTS = Object.freeze([
  "demo_landed", "fallback_shown", "fallback_cta_clicked", "webgl_load_started", "webgl_load_complete",
  "demo_started", "round_completed", "augment_selected", "first_unit_purchased", "match_completed",
  "cta_modal_shown", "cta_clicked", "play_again_clicked", "book_site_clicked", "demo_abandoned",
]);

export const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const STORAGE_KEY = "cotsl_play_q";
// Ruling F-3: record mode (?debug=1) mirrors under its own key and clears it at load, so a later
// send-mode load in the same tab never sends what a debug session recorded.
const RECORD_KEY = "cotsl_play_q_debug";
const MAX_QUEUE = 200;

// crypto.getRandomValues works in insecure contexts; crypto.randomUUID does not.
export function uuidV4() {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function memoryStorage() {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: k => { m.delete(k); },
  };
}

export function isPrivateHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h.endsWith(".local")
    || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h);
}

const utf8Len = text => new TextEncoder().encode(text).length;

function hostOf(referrer) {
  try { return referrer ? new URL(referrer).hostname || null : null; } catch { return null; }
}

export function createTelemetry(env, opts) {
  const { collectorUrl, isMobile, mode = "send", flushBytes = 16000, batchSize = 10 } = opts;
  const record = mode === "record";
  const enabled = record || (!!collectorUrl && !isPrivateHost(env.hostname));

  const sessionId = env.uuid();
  const browser = browserName(env.userAgent || "");
  const referrerHost = hostOf(env.referrer);

  let queue = [];
  let seq = 0;
  let pending = null;   // a batch that failed once, held apart from the queue for exactly one retry
  let inFlight = false;
  let loadStartedAt = null;
  let openMatch = false, matchStartedAt = 0, lastRound = 0, abandonedSent = false;

  const key = record ? RECORD_KEY : STORAGE_KEY;
  const storeGet = () => { try { return env.storage.getItem(key); } catch { return null; } };
  const storeSet = v => { try { env.storage.setItem(key, v); } catch { /* a failed mirror is ignored */ } };
  const storeDel = () => { try { env.storage.removeItem(key); } catch { /* ignored */ } };
  const mirror = () => { const all = pending ? pending.concat(queue) : queue; if (all.length) storeSet(JSON.stringify(all)); else storeDel(); };
  // The cap covers queue plus pending: oldest queued events go first, then the pending batch.
  const trim = () => {
    const over = queue.length + (pending ? pending.length : 0) - MAX_QUEUE;
    if (over <= 0) return;
    const cut = Math.min(over, queue.length);
    queue.splice(0, cut);
    if (queue.length + (pending ? pending.length : 0) > MAX_QUEUE) pending = null;
  };

  if (record) storeDel();
  else if (enabled) {
    try {
      const stored = JSON.parse(storeGet() || "[]");
      if (Array.isArray(stored)) { queue = stored.filter(e => e && typeof e === "object" && !Array.isArray(e)); trim(); }
    } catch { queue = []; }
  }

  function enqueue(name, props) {
    const event = {
      event_name: name, session_id: sessionId, timestamp: new Date(env.now()).toISOString(),
      client_seq: seq++, props, browser, is_mobile: !!isMobile, referrer_host: referrerHost,
    };
    queue.push(event);
    trim();
    mirror();
    if (record) console.debug("track", name, JSON.stringify(props));
  }

  // Takes one batch synchronously, so the sendBeacon call is made before any await.
  // Only one send is in flight at a time; `force` (page hide) always attempts.
  async function sendNext(force) {
    if (!enabled || record) return;
    if (inFlight && !force) return;
    if (!pending && queue.length === 0) return;
    let batch, attempt;
    if (pending) { batch = pending; attempt = 1; pending = null; }
    else {
      let n = 0, size = 2;
      while (n < queue.length) {
        const add = utf8Len(JSON.stringify(queue[n])) + (n ? 1 : 0);
        if (n > 0 && size + add > flushBytes) break;
        size += add; n++;
      }
      batch = queue.splice(0, n); attempt = 0;
    }
    mirror();
    const body = JSON.stringify(batch);
    const hadFlight = inFlight;
    inFlight = true;
    try {
      let sent = false;
      try { sent = env.sendBeacon(collectorUrl, body) === true; } catch { sent = false; }
      if (!sent) {
        try {
          await env.fetch(collectorUrl, {
            method: "POST", body, keepalive: true, credentials: "same-origin",
            headers: { "Content-Type": "text/plain;charset=UTF-8" },
          });
          sent = true;
        } catch { sent = false; }
      }
      if (!sent && attempt === 0) {
        if (pending) queue.unshift(...batch); else pending = batch;
        trim();
        mirror();
      }
    } finally { if (!hadFlight) inFlight = false; }
  }
  const flush = () => sendNext(false);

  function track(name, props = {}) {
    if (!EVENTS.includes(name)) throw new Error(`unknown event: ${name}`);
    if (!enabled) return;
    const finalProps = { ...props };
    const now = env.now();
    if (name === "webgl_load_started") loadStartedAt = now;
    else if (name === "webgl_load_complete" && loadStartedAt !== null) finalProps.load_duration_ms = now - loadStartedAt;
    else if (name === "demo_started") { openMatch = true; matchStartedAt = now; lastRound = 0; }
    else if (name === "round_completed" && typeof props.round_number === "number") lastRound = props.round_number;
    else if (name === "match_completed") openMatch = false;
    enqueue(name, finalProps);
    if (!record && queue.length >= batchSize) flush().catch(() => {});
  }

  function onPageHide() {
    if (!enabled) return Promise.resolve();
    if (openMatch && !abandonedSent) {
      abandonedSent = true;
      enqueue("demo_abandoned", {
        last_round_reached: lastRound,
        time_in_demo_sec: Math.round((env.now() - matchStartedAt) / 1000),
      });
    }
    return sendNext(true).catch(() => {});
  }

  return { track, flush, onPageHide, get queued() { return queue.length + (pending ? pending.length : 0); } };
}
