// The loader's cacheControl: only the versioned build folder (b/<ver>/, relative or absolute)
// may live in the UnityCache; a dev build's ./Build/ files and cta.json are never served stale.
export function cachePolicy(url) {
  return /^b\/|\/b\//.test(url) ? "immutable" : "no-store";
}
