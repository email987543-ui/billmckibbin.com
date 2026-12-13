// A random 64-bit match seed as a decimal string (spec M6). randomValues fills a
// Uint32Array(2) in place; element 0 is the high word.
export function seedString(randomValues) {
  const a = new Uint32Array(2);
  randomValues(a);
  return ((BigInt(a[0]) << 32n) | BigInt(a[1])).toString();
}
