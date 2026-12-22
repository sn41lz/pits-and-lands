import test from 'node:test';
import assert from 'node:assert/strict';
import { mul, div, inv, alphaPow, EXP } from '../src/gf256.js';
import { C1, C2 } from '../src/rs.js';
import { uniform } from '../src/prng.js';

/** Schoolbook carry-less multiply, independent of the log tables. */
function slowMul(a, b) {
  let p = 0;
  for (let i = 0; i < 8; i++) if ((b >> i) & 1) p ^= a << i;
  for (let i = 14; i >= 8; i--) if ((p >> i) & 1) p ^= 0x11d << (i - 8);
  return p;
}

test('GF(256): table multiply matches polynomial multiply for all 65536 pairs', () => {
  for (let a = 0; a < 256; a++) {
    for (let b = 0; b < 256; b++) {
      if (mul(a, b) !== slowMul(a, b)) assert.fail(`${a} * ${b}`);
    }
  }
});

test('GF(256): inverses, division and generator order', () => {
  for (let a = 1; a < 256; a++) {
    assert.equal(mul(a, inv(a)), 1);
    assert.equal(mul(div(77, a), a), 77);
  }
  assert.equal(new Set(EXP.subarray(0, 255)).size, 255, 'alpha generates every nonzero element');
  assert.equal(mul(alphaPow(-3), alphaPow(3)), 1);
  assert.throws(() => div(1, 0), RangeError);
});

for (const [name, code] of [['C1 (32,28)', C1], ['C2 (28,24)', C2]]) {
  const next = uniform(code.n);
  const int = (n) => Math.floor(next() * n);
  const randomWord = () => code.encode(Uint8Array.from({ length: code.n }, () => int(256)));
  const pick = (count) => {
    const set = new Set();
    while (set.size < count) set.add(int(code.n));
    return [...set];
  };
  const corrupt = (word, positions) => {
    for (const p of positions) word[p] ^= 1 + int(255);
  };

  test(`${name}: codewords have zero syndromes, checked with independent arithmetic`, () => {
    for (let trial = 0; trial < 50; trial++) {
      const word = randomWord();
      for (let j = 0; j < 4; j++) {
        let root = 1;
        for (let i = 0; i < j; i++) root = slowMul(root, 2);
        let s = 0;
        for (const symbol of word) s = slowMul(s, root) ^ symbol;
        assert.equal(s, 0);
      }
    }
  });

  test(`${name}: corrects every mix with 2 * errors + erasures <= 4`, () => {
    for (let errors = 0; errors <= 2; errors++) {
      for (let erasures = 0; 2 * errors + erasures <= 4; erasures++) {
        for (let trial = 0; trial < 300; trial++) {
          const word = randomWord();
          const original = word.slice();
          const positions = pick(errors + erasures);
          corrupt(word, positions);
          const result = code.decode(word, positions.slice(0, erasures));
          assert.equal(result, errors + erasures, `${errors} errors, ${erasures} erasures`);
          assert.deepEqual(word, original);
        }
      }
    }
  });

  test(`${name}: refuses 5 erasures and leaves failed words untouched`, () => {
    assert.equal(code.decode(randomWord(), [0, 1, 2, 3, 4]), -1);
    let detected = 0;
    for (let trial = 0; trial < 500; trial++) {
      const word = randomWord();
      corrupt(word, pick(3));
      const damaged = word.slice();
      if (code.decode(word) === -1) {
        detected++;
        assert.deepEqual(word, damaged);
      }
    }
    // Three errors exceed the guarantee: nearly all are caught, a few slip through.
    assert.ok(detected > 450, `detected ${detected} of 500`);
  });
}
