// The Unity loader's own dialogs (ruling F-5): the config passed to createUnityInstance carries
// showBanner(msg, type) and errorHandler(message, filename, lineno), and neither ever calls alert.
// The decisions are these pure functions; boot.js does the logging and the card.
// To be checked against the real loader at Task 12 (the first real build's smoke).

// showBanner: "fail" (an error before the instance has started: the failed-loader path, the
// no-WebGL2 card), "error" (console.error) or "warn" (console.warn).
export function bannerAction(type, started) {
  if (type === "error") return started ? "error" : "fail";
  return "warn";
}

// errorHandler's return value: true (handled, no dialog) for an error whose file is not under the
// build base; false for the build's own files, which the loader then handles itself.
export function errorHandled(filename, buildBase, pageHref) {
  try {
    const base = new URL(String(buildBase).replace(/\/*$/, "/"), pageHref).href;
    return !new URL(String(filename || ""), pageHref).href.startsWith(base);
  } catch { return true; }
}
