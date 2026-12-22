import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EFM_TABLE, EFM_INVERSE, FRAME_CHANNEL_BITS, encodeFrame, decodeSymbol,
} from '../src/efm.js';
import { toLevels, readSignal, sliceSignal } from '../src/channel.js';
import { gaussian, uniform } from '../src/prng.js';

/** Zero runs between consecutive ones in a bit string. */
const innerRuns = (s) => s.slice(s.indexOf('1') + 1, s.lastIndexOf('1') + 1)
  .split('1').slice(0, -1).map((z) => z.length);

test('EFM table: 256 distinct words that all satisfy d = 2, k = 10', () => {
  assert.equal(EFM_TABLE.length, 256);
  assert.equal(new Set(EFM_TABLE).size, 256);
  // Enumerate legal words from scratch. Exactly 267 exist; the standard uses 256.
  const legal = new Set();
  for (let w = 0; w < 1 << 14; w++) {
    const s = w.toString(2).padStart(14, '0');
    if (/^0{11}|0{11}$|^0*$/.test(s)) continue;
    if (innerRuns(s).every((z) => z >= 2 && z <= 10)) legal.add(w);
  }
  assert.equal(legal.size, 267);
  for (const word of EFM_TABLE) assert.ok(legal.has(word), word.toString(2));
});

test('EFM table: inverse agrees, and most random words are detectably invalid', () => {
  EFM_TABLE.forEach((word, byte) => assert.equal(EFM_INVERSE[word], byte));
  assert.equal(EFM_INVERSE.filter((b) => b < 0).length, 16384 - 256);
});

test('EFM frames: 588 bits, runs of 3T to 11T across frame borders, DSV stays bounded', () => {
  const next = uniform(5);
  const state = { level: 1, dsv: 0 };
  let stream = '';
  let worst = 0;
  for (let f = 0; f < 300; f++) {
    const bytes = Array.from({ length: 33 }, () => Math.floor(next() * 256));
    const bits = encodeFrame(bytes, state);
    assert.equal(bits.length, FRAME_CHANNEL_BITS);
    bytes.forEach((b, s) => assert.equal(decodeSymbol(bits, s), b));
    stream += bits.join('');
    worst = Math.max(worst, Math.abs(state.dsv));
  }
  const runs = innerRuns(stream);
  assert.equal(Math.min(...runs), 2);
  assert.equal(Math.max(...runs), 10);
  assert.ok(worst < 100, `DSV reached ${worst}`);
});

test('optical channel: clean at full signal, hopeless at none', () => {
  const next = uniform(9);
  const count = (severity) => {
    let wrong = 0;
    for (let f = 0; f < 60; f++) {
      const bytes = Array.from({ length: 33 }, () => Math.floor(next() * 256));
      const signal = readSignal(toLevels(encodeFrame(bytes)), () => severity, gaussian(f));
      const bits = sliceSignal(signal);
      bytes.forEach((b, s) => { if (decodeSymbol(bits, s) !== b) wrong++; });
    }
    return wrong / (60 * 33);
  };
  assert.equal(count(0), 0);
  assert.ok(count(1) > 0.95);
  const partial = count(0.6);
  assert.ok(partial > 0.001 && partial < 0.5, `partial signal gives ${partial}`);
});
