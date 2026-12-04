// Device classification for the demo page (spec S2, copy doc §2 detection logic).
// env = {ua, maxTouchPoints, coarsePointer, viewportWidth, screenWidth, screenHeight, webgl2}

// iPad: "iPad" in the UA, or iPadOS's desktop-class Macintosh UA on a touch device whose
// shorter screen side is tablet-sized (an iPhone in "Request Desktop Website" fails that clause).
export function isIpad(env) {
  return /iPad/.test(env.ua) ||
    (/Macintosh/.test(env.ua) && env.maxTouchPoints > 1 && Math.min(env.screenWidth, env.screenHeight) >= 600);
}

function isPhone(env) {
  const { ua, coarsePointer, viewportWidth, screenWidth, screenHeight } = env;
  return /iPhone|iPod/.test(ua) ||
    (/Android/.test(ua) && /Mobile/.test(ua)) ||
    (coarsePointer && Math.min(screenWidth, screenHeight) < 600) ||   // the screen clause: desktop mode cannot change it
    (coarsePointer && viewportWidth < 768 && !isIpad(env));
}

// Phones first, so telemetry's is_mobile holds with or without WebGL 2; boot.js plays a phone that has WebGL 2
// and shows a phone without it the no-WebGL2 card.
export function classify(env) {
  if (isPhone(env)) return "phone";
  if (!env.webgl2) return "nowebgl2";
  return "build";
}

export function platform(env) {
  if (/iPhone|iPod/.test(env.ua)) return "iphone";
  if (isIpad(env)) return "ipad";
  if (/Android/.test(env.ua)) return "android";
  return "desktop";
}

export function browserName(ua) {
  if (/Edg\//.test(ua)) return "Edge";
  if (/Chrome\//.test(ua)) return "Chrome";
  if (/Firefox\//.test(ua)) return "Firefox";
  if (/Safari\//.test(ua)) return "Safari";
  return "Other";
}
