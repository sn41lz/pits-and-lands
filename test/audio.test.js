import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeWav, decodeWav, toCdPcm, SAMPLE_RATE } from '../src/wav.js';
import { synthLoop } from '../src/synth.js';

test('WAV: 16-bit stereo round trip is exact', () => {
  const pcm = Int16Array.from([0, 1, -1, 32767, -32768, 1234, -4321, 42]);
  assert.deepEqual(decodeWav(encodeWav(pcm)), pcm);
});

test('WAV: 24-bit and float mono input, with an unknown chunk to skip', () => {
  const build = (code, bits, write) => {
    const width = bits / 8;
    const bytes = new Uint8Array(12 + 10 + 24 + 8 + 2 * width);
    const view = new DataView(bytes.buffer);
    const tag = (o, s) => [...s].forEach((c, i) => { bytes[o + i] = c.charCodeAt(0); });
    tag(0, 'RIFF'); tag(8, 'WAVE');
    tag(12, 'JUNK'); view.setUint32(16, 1, true); // odd size, so one pad byte follows
    tag(22, 'fmt '); view.setUint32(26, 16, true);
    view.setUint16(30, code, true); view.setUint16(32, 1, true);
    view.setUint32(34, SAMPLE_RATE, true); view.setUint16(44, bits, true);
    tag(46, 'data'); view.setUint32(50, 2 * width, true);
    write(view, 54);
    return decodeWav(bytes);
  };
  const expected = Int16Array.from([16384, 16384, -16384, -16384]);
  assert.deepEqual(build(1, 24, (v, o) => {
    v.setUint8(o + 2, 0x40);
    v.setUint8(o + 5, 0xc0);
  }), expected);
  assert.deepEqual(build(3, 32, (v, o) => {
    v.setFloat32(o, 0.5, true);
    v.setFloat32(o + 4, -0.5, true);
  }), expected);
});

test('WAV: rejects junk with a clear error', () => {
  assert.throws(() => decodeWav(new Uint8Array(100)), /not a WAV/);
});

test('resampling: length and pitch survive 48 kHz to 44.1 kHz', () => {
  const input = Float32Array.from({ length: 48000 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 441 * i) / 48000));
  const pcm = toCdPcm([input], 48000);
  assert.equal(pcm.length, 2 * 44100);
  let crossings = 0;
  for (let i = 2; i < pcm.length; i += 2) if (pcm[i - 2] < 0 && pcm[i] >= 0) crossings++;
  assert.ok(Math.abs(crossings - 441) <= 1);
});

test('synth: deterministic, frame-aligned, unclipped and seamless', () => {
  const pcm = synthLoop();
  assert.deepEqual(synthLoop(), pcm);
  assert.equal(pcm.length, 8 * SAMPLE_RATE * 2);
  assert.equal(pcm.length % 12, 0);
  let peak = 0;
  let step = 0;
  for (let i = 0; i < pcm.length; i++) {
    peak = Math.max(peak, Math.abs(pcm[i]));
    if (i >= 2) step = Math.max(step, Math.abs(pcm[i] - pcm[i - 2]));
  }
  assert.ok(peak > 20000 && peak < 32767);
  assert.ok(Math.abs(pcm[0] - pcm[pcm.length - 2]) <= step, 'no click at the loop point');
});
