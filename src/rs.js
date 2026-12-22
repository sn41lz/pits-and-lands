// Shortened Reed-Solomon codes with 4 parity symbols (minimum distance 5).
//
// Position 0 of a codeword is the highest-degree coefficient, and the generator
// has roots alpha^0..alpha^3, so a valid codeword c satisfies
//   sum_i c[i] * alpha^(j * (n - 1 - i)) = 0   for j = 0..3.
//
// Distance 5 means any pattern with 2 * errors + erasures <= 4 is correctable.

import { mul, div, alphaPow } from './gf256.js';

export const PARITY = 4;

export class ReedSolomon {
  /**
   * @param {number} n total symbols per codeword
   * @param {number} parityStart index of the first of the 4 parity symbols.
   *   CDs put C2 parity in the middle of the word and C1 parity at the end.
   */
  constructor(n, parityStart = n - PARITY) {
    this.n = n;
    this.parityStart = parityStart;
    this.roots = Uint8Array.from({ length: PARITY }, (_, j) => alphaPow(j));
    this.locators = Uint8Array.from({ length: n }, (_, i) => alphaPow(n - 1 - i));
    this.syndromes = new Uint8Array(PARITY);
    this.encodeTable = this.#buildEncodeTable();
  }

  // Encoding is linear, so the parity contributed by each data position and value
  // is tabulated. Each row comes from asking the decoder to fill in 4 "erased"
  // parity symbols, which works wherever the parity sits in the word.
  #buildEncodeTable() {
    const parityPositions = [0, 1, 2, 3].map((k) => this.parityStart + k);
    const table = new Uint8Array(this.n * 256 * PARITY);
    for (let i = 0; i < this.n; i++) {
      if (parityPositions.includes(i)) continue;
      const word = new Uint8Array(this.n);
      word[i] = 1;
      if (this.decode(word, parityPositions) < 0) throw new Error('bad RS parameters');
      for (let v = 0; v < 256; v++) {
        for (let k = 0; k < PARITY; k++) {
          table[(i * 256 + v) * PARITY + k] = mul(v, word[this.parityStart + k]);
        }
      }
    }
    return table;
  }

  /** Fill in the parity symbols of `word` in place. */
  encode(word) {
    let p0 = 0, p1 = 0, p2 = 0, p3 = 0;
    const { parityStart, n, encodeTable: t } = this;
    for (let i = 0; i < n; i++) {
      if (i === parityStart) i += PARITY;
      if (i >= n) break;
      const o = (i * 256 + word[i]) * PARITY;
      p0 ^= t[o];
      p1 ^= t[o + 1];
      p2 ^= t[o + 2];
      p3 ^= t[o + 3];
    }
    word[parityStart] = p0;
    word[parityStart + 1] = p1;
    word[parityStart + 2] = p2;
    word[parityStart + 3] = p3;
    return word;
  }

  /** Compute syndromes into this.syndromes. Returns true if they are all zero. */
  check(word) {
    let any = 0;
    for (let j = 0; j < PARITY; j++) {
      let s = 0;
      for (let i = 0; i < this.n; i++) s = mul(s, this.roots[j]) ^ word[i];
      this.syndromes[j] = s;
      any |= s;
    }
    return any === 0;
  }

  /**
   * Correct `word` in place.
   * @param {Uint8Array} word
   * @param {number[]} erasures positions known to be unreliable
   * @returns {number} symbols changed, or -1 if uncorrectable (word untouched)
   */
  decode(word, erasures = []) {
    const f = erasures.length;
    if (f > PARITY) return -1;
    if (this.check(word)) return 0;
    const S = this.syndromes;

    // Erasure locator polynomial: product of (1 - X_k x).
    let lambda = [1, 0, 0, 0, 0];
    for (const pos of erasures) {
      const X = this.locators[pos];
      for (let i = PARITY; i > 0; i--) lambda[i] ^= mul(X, lambda[i - 1]);
    }

    // Berlekamp-Massey, started from the erasure locator.
    let b = lambda.slice();
    let el = f;
    for (let r = f + 1; r <= PARITY; r++) {
      let d = 0;
      for (let i = 0; i < r; i++) d ^= mul(lambda[i], S[r - 1 - i]);
      const xb = [0, b[0], b[1], b[2], b[3]];
      if (d === 0) {
        b = xb;
        continue;
      }
      const next = lambda.map((l, i) => l ^ mul(d, xb[i]));
      if (2 * el <= r + f - 1) {
        el = r + f - el;
        b = lambda.map((l) => div(l, d));
      } else {
        b = xb;
      }
      lambda = next;
    }

    let degree = PARITY;
    while (degree > 0 && lambda[degree] === 0) degree--;
    if (degree === 0 || 2 * (degree - f) + f > PARITY) return -1;

    // Error evaluator: S(x) * lambda(x) mod x^4.
    const omega = [0, 0, 0, 0];
    for (let i = 0; i < PARITY; i++) {
      for (let j = 0; j <= i; j++) omega[i] ^= mul(S[j], lambda[i - j]);
    }

    // Chien search over real positions only, then Forney for the magnitudes.
    const fixes = [];
    for (let pos = 0; pos < this.n; pos++) {
      const X = this.locators[pos];
      const xi = div(1, X);
      let value = 0;
      for (let i = degree; i >= 0; i--) value = mul(value, xi) ^ lambda[i];
      if (value !== 0) continue;
      let num = 0;
      for (let i = PARITY - 1; i >= 0; i--) num = mul(num, xi) ^ omega[i];
      const slope = lambda[1] ^ mul(lambda[3], mul(xi, xi)); // formal derivative
      if (slope === 0) return -1;
      fixes.push([pos, mul(X, div(num, slope))]);
    }
    if (fixes.length !== degree) return -1;

    for (const [pos, e] of fixes) word[pos] ^= e;
    if (!this.check(word)) {
      for (const [pos, e] of fixes) word[pos] ^= e;
      return -1;
    }
    return fixes.reduce((count, [, e]) => count + (e !== 0), 0);
  }
}

/** C1, the inner code: 28 data + 4 parity, parity at the end. */
export const C1 = new ReedSolomon(32, 28);
/** C2, the outer code: 24 data + 4 parity, parity in the middle. */
export const C2 = new ReedSolomon(28, 12);
