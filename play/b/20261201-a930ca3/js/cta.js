// The store-button flag, /play/cta.json (spec §6 call 8). A missing or bad file, or an empty
// URL for the visitor's platform, means no button.

// Ruling F-2: a store or page URL is used only when new URL(u) parses and its scheme is https:.
// Anything else (scheme-less, http:, javascript:, a protocol-relative //host) is the empty string.
export function httpsUrl(u) {
  if (typeof u !== "string" || u === "") return "";
  try { return new URL(u).protocol === "https:" ? u : ""; } catch { return ""; }
}

export function parseCta(text) {
  let o;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  if (typeof o.store_button !== "boolean") return null;
  for (const k of ["apple_url", "google_url", "page_url"]) if (typeof o[k] !== "string") return null;
  return { ...o, apple_url: httpsUrl(o.apple_url), google_url: httpsUrl(o.google_url), page_url: httpsUrl(o.page_url) };
}

const BY_PLATFORM = {
  ipad: ["apple", "apple_url"],
  iphone: ["apple", "apple_url"],
  android: ["google", "google_url"],
  desktop: ["page", "page_url"],
};

export function storeTarget(cta, platform) {
  if (!cta || !cta.store_button) return null;
  const pick = BY_PLATFORM[platform];
  if (!pick) return null;
  const url = cta[pick[1]];
  return url ? { target_store: pick[0], url } : null;
}
