// Cross-Interleaved Reed-Solomon Code: the encoder half.
//
// 6 stereo samples (24 bytes) go in per frame, 32 bytes come out. On the way:
//   1. even samples are delayed 2 frames and moved away from odd ones,
//   2. C2 adds 4 parity bytes (positions 12..15),
//   3. byte i is delayed by 4*i frames, spreading one C2 word over 109 frames,
//   4. C1 adds 4 parity bytes (positions 28..31),
//   5. alternate bytes are delayed 1 frame, and parity bytes are inverted.
//
// The programme is treated as a loop, so all delays wrap around. That makes the
// encoded stream exactly periodic: a short track can tile an entire disc.

import { C1, C2 } from './rs.js';

export const SAMPLES_PER_FRAME = 6;
export const AUDIO_BYTES = 24;
export const C2_BYTES = 28;
export const FRAME_BYTES = 32;
export const INTERLEAVE_STEP = 4; // "D" in the standard
export const MAX_INTERLEAVE = INTERLEAVE_STEP * (C2_BYTES - 1); // 108 frames

/** Where each input byte (L0 R0 L1 R1 ... L5 R5, high byte first) sits in a C2 word. */
export const SCRAMBLE = Uint8Array.from([
  0, 1, 6, 7, 16, 17, 22, 23, 2, 3, 8, 9,
  18, 19, 24, 25, 4, 5, 10, 11, 20, 21, 26, 27,
]);
/** Extra delay, in frames, of each input byte. Even-numbered samples wait 2 frames. */
export const SCRAMBLE_DELAY = Uint8Array.from({ length: AUDIO_BYTES }, (_, j) =>
  (j >> 2) % 2 === 0 ? 2 : 0,
);
/** Final 1-frame delay applied to alternate bytes of each C1 word. */
export const symbolDelay = (i) => (i & 1 ? 0 : 1);
/** Parity bytes are stored inverted, so digital silence is not all zeros. */
export const PARITY_INVERT = Uint8Array.from({ length: FRAME_BYTES }, (_, i) =>
  (i >= 12 && i < 16) || i >= 28 ? 0xff : 0,
);

/** Serialise one 16-bit sample pair block: frame `f` of interleaved stereo PCM. */
function audioByte(pcm, frame, j) {
  const sample = pcm[frame * SAMPLES_PER_FRAME * 2 + (j >> 1)];
  return j & 1 ? sample & 0xff : (sample >> 8) & 0xff;
}

/** Trim PCM (interleaved stereo Int16) to a whole number of frames, padding with silence. */
export function padToFrames(pcm) {
  const block = SAMPLES_PER_FRAME * 2;
  const frames = Math.max(1, Math.ceil(pcm.length / block));
  if (pcm.length === frames * block) return pcm;
  const out = new Int16Array(frames * block);
  out.set(pcm);
  return out;
}

/**
 * CIRC-encode a looping programme.
 * @param {Int16Array} input interleaved stereo samples
 * @returns {{frames: number, symbols: Uint8Array, pcm: Int16Array}}
 *   `symbols` holds 32 bytes per frame, in the order they are written to disc.
 */
export function encodeCirc(input) {
  const pcm = padToFrames(input);
  const N = pcm.length / (SAMPLES_PER_FRAME * 2);
  const wrap = (f) => ((f % N) + N) % N;

  const c2 = new Uint8Array(N * C2_BYTES);
  const word2 = new Uint8Array(C2_BYTES);
  for (let q = 0; q < N; q++) {
    for (let j = 0; j < AUDIO_BYTES; j++) {
      word2[SCRAMBLE[j]] = audioByte(pcm, wrap(q - SCRAMBLE_DELAY[j]), j);
    }
    C2.encode(word2);
    c2.set(word2, q * C2_BYTES);
  }

  const symbols = new Uint8Array(N * FRAME_BYTES);
  const word1 = new Uint8Array(FRAME_BYTES);
  for (let w = 0; w < N; w++) {
    for (let i = 0; i < C2_BYTES; i++) {
      word1[i] = c2[wrap(w - INTERLEAVE_STEP * i) * C2_BYTES + i];
    }
    C1.encode(word1);
    for (let i = 0; i < FRAME_BYTES; i++) {
      symbols[wrap(w + symbolDelay(i)) * FRAME_BYTES + i] = word1[i] ^ PARITY_INVERT[i];
    }
  }
  return { frames: N, symbols, pcm };
}
