// Every line the page shows.

// The English table: the source of truth, and the fallback for any line a language table lacks. The stager reads
// the page title and the no-script line from the one-line forms below.
export const EN = {
  loading: {
    headline: "Preparing the board.",
    subhead: "Five rounds. The Lake keeps count.",
    still: "(Still loading. Almost there.)",
  },
  fallback: {
    store: "Get the full game",
  },
  nowebgl2: {
    title: "This browser cannot open the board.",
    body: "The demo needs WebGL 2, which this browser lacks or has turned off. A current Chrome, Firefox, Safari or Edge will run it.",
  },
  zoom: { fit: "Fit" },
  sideways: { line: "Turn your phone upright to play." },
  page: { title: "The Chronicles auto-battler" },
  a11y: { canvas: "The Chronicles auto-battler demo: the game board", progress: "Loading the demo" },
  noscript: { line: "The demo needs JavaScript. Turn it on to play." },
};

// One table module per shipped language besides English, loaded only when the browser's language picks it (a visitor
// downloads one table, never all of them). Only en is filled so far; an empty table falls back to English line by line.
export const LOADERS = {
  es: () => import("./copy.es.js"),
  "pt-BR": () => import("./copy.pt-BR.js"),
  fr: () => import("./copy.fr.js"),
  de: () => import("./copy.de.js"),
  ja: () => import("./copy.ja.js"),
  ko: () => import("./copy.ko.js"),
  "zh-Hans": () => import("./copy.zh-Hans.js"),
};
export const CODES = ["en", ...Object.keys(LOADERS)];

// The shipped language nearest a browser tag, by the same rules as the game's LanguagePick
// (web/play/test/lang-map.json is the shared table of cases). Only simplified Chinese ships.
export function languageFromBrowser(tag) {
  if (typeof tag !== "string" || tag.trim() === "") return "en";
  const parts = tag.trim().replace(/_/g, "-").split("-");
  const base = parts[0].toLowerCase();
  if (base === "zh") {
    let simplified = false;
    for (const p of parts.slice(1).map((s) => s.toLowerCase())) {
      if (p === "hant" || p === "tw" || p === "hk" || p === "mo") { simplified = false; break; }
      if (p === "hans" || p === "cn" || p === "sg") simplified = true;
    }
    return simplified ? "zh-Hans" : "en";
  }
  const codes = CODES;
  const full = parts.join("-").toLowerCase();
  const exact = codes.find((c) => c.toLowerCase() === full) || codes.find((c) => c.toLowerCase() === base);
  if (exact) return exact;
  return codes.find((c) => c.toLowerCase().startsWith(base + "-")) || "en";  // pt gives pt-BR
}

// The English table with a language's own lines laid over it, per line.
export function copyFor(code, tables = {}) {
  const out = {};
  const own = (tables && tables[code]) || {};
  for (const [group, lines] of Object.entries(EN)) out[group] = { ...lines, ...(own[group] || {}) };
  return out;
}

// The English copy: what the page shows until (and unless) a language's table says otherwise. The page's own copy comes
// from loadCopy.
export const COPY = copyFor("en");

// True when a table holds at least one line (an empty table is English throughout).
function hasLines(table) {
  return Object.values(table || {}).some((lines) => lines && Object.keys(lines).length > 0);
}

// The page's copy for a browser tag: { lang, copy }. Only the chosen language's table is imported; English imports nothing
// and answers at once. lang is the language the page's text is in, for <html lang>: the chosen code when its table holds
// lines, else "en" (an empty table, or one that fails to load or takes longer than boundMs, is English throughout).
export function loadCopy(tag, loaders = LOADERS, boundMs = 3000) {
  const code = languageFromBrowser(tag);
  const english = { lang: "en", copy: copyFor("en") };
  const load = loaders[code];
  if (code === "en" || typeof load !== "function") return Promise.resolve(english);
  let timer;
  const bound = new Promise((resolve) => { timer = setTimeout(() => resolve(null), boundMs); });
  const read = Promise.resolve().then(load).then((m) => (m && m.default) || {});
  return Promise.race([read, bound]).catch(() => null).then((table) => {
    clearTimeout(timer);
    return hasLines(table) ? { lang: code, copy: copyFor(code, { [code]: table }) } : english;
  });
}

// The placeholder prefix, spelled with an escape so the publish gate's scan for the bare word
// matches only placeholder values.
const PLACEHOLDER_PREFIX = "\u0044RAFT: ";

// The dotted keys whose text still carries the placeholder prefix (in the English copy unless another is given).
export function draftKeys(copy = COPY) {
  const out = [];
  for (const [group, lines] of Object.entries(copy)) {
    for (const [key, text] of Object.entries(lines)) {
      if (text.startsWith(PLACEHOLDER_PREFIX)) out.push(group + "." + key);
    }
  }
  return out;
}
