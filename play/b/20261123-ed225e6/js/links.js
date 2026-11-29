// When to open a link the game asked for: at once if the pointer is already up (the
// activation from that pointerup is still current), else wait for the pointerup.
export function openPolicy(pressed) {
  return pressed ? "defer" : "now";
}
