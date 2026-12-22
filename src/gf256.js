// Arithmetic in GF(2^8) with the Compact Disc field polynomial
// x^8 + x^4 + x^3 + x^2 + 1 (0x11D). alpha = 2 is a primitive element.

export const PRIMITIVE_POLY = 0x11d;

/** EXP[i] = alpha^i, doubled in length so log sums never need a modulo. */
export const EXP = new Uint8Array(510);
/** LOG[alpha^i] = i. LOG[0] is meaningless and left at 0. */
export const LOG = new Uint8Array(256);

for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= PRIMITIVE_POLY;
}

export const add = (a, b) => a ^ b;

export const mul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

export function div(a, b) {
  if (b === 0) throw new RangeError('division by zero in GF(256)');
  return a === 0 ? 0 : EXP[LOG[a] + 255 - LOG[b]];
}

export const inv = (a) => div(1, a);

/** alpha^n for any integer n, including negative ones. */
export const alphaPow = (n) => EXP[((n % 255) + 255) % 255];
