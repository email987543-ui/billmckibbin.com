// Every line the page shows.

export const COPY = {
  loading: {
    headline: "Preparing the board.",
    subhead: "Five rounds. The Lake keeps count.",
    still: "(Still loading. Almost there.)",
  },
  fallback: {
    title: "This demo plays best on a larger screen.",
    body: "The demo is five rounds of the Chronicles auto-battler, made for a computer or a tablet. On a phone the board is too small to read.",
    closing: "Come back on a computer or tablet: billmckibbin.com/play",
    store: "Get the full game",
  },
  nowebgl2: {
    title: "This browser cannot open the board.",
    body: "The demo needs WebGL 2, which this browser lacks or has turned off. A current Chrome, Firefox, Safari or Edge will run it.",
  },
  page: { title: "The Chronicles auto-battler" },
  music: { line: "Some music was created with AI tools." },
  a11y: { canvas: "The Chronicles auto-battler demo: the game board", progress: "Loading the demo" },
  noscript: { line: "The demo needs JavaScript. Turn it on to play." },
};

// The placeholder prefix, spelled with an escape so the publish gate's scan for the bare word
// matches only placeholder values.
const PLACEHOLDER_PREFIX = "\u0044RAFT: ";

// The dotted keys whose text still carries the placeholder prefix.
export function draftKeys() {
  const out = [];
  for (const [group, lines] of Object.entries(COPY)) {
    for (const [key, text] of Object.entries(lines)) {
      if (text.startsWith(PLACEHOLDER_PREFIX)) out.push(group + "." + key);
    }
  }
  return out;
}
