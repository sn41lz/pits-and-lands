// A small deterministic synth, so the demo needs no audio files.
// Four bars of Am7 - Fmaj7 - C - G at 120 BPM: exactly 8 s, which loops seamlessly.

import { SAMPLE_RATE } from './wav.js';

const BEAT = 0.5;
const LOOP_SECONDS = 16 * BEAT;
const CHORDS = [
  { bass: 45, notes: [57, 60, 64, 67] },
  { bass: 41, notes: [57, 60, 64, 65] },
  { bass: 48, notes: [55, 60, 64, 67] },
  { bass: 43, notes: [55, 59, 62, 67] },
];
const ARPEGGIO = [0, 1, 2, 3, 2, 1, 3, 2];

const frequency = (midi) => 440 * 2 ** ((midi - 69) / 12);

export function synthLoop() {
  const length = LOOP_SECONDS * SAMPLE_RATE;
  const left = new Float64Array(length);
  const right = new Float64Array(length);

  // Notes that ring past the end wrap to the start, so the loop has no seam.
  const note = (midi, start, seconds, gain, pan, partials, attack) => {
    const w = (2 * Math.PI * frequency(midi)) / SAMPLE_RATE;
    const begin = Math.round(start * SAMPLE_RATE);
    const total = Math.round(seconds * SAMPLE_RATE);
    for (let i = 0; i < total; i++) {
      const t = i / total;
      const envelope = Math.min(1, i / (attack * SAMPLE_RATE)) * (1 - t) ** 2;
      let v = 0;
      partials.forEach((amp, h) => { v += amp * Math.sin(w * (h + 1) * i) * (1 - t) ** (h * 1.5); });
      const n = (begin + i) % length;
      left[n] += v * envelope * gain * (1 - pan);
      right[n] += v * envelope * gain * (1 + pan);
    }
  };

  CHORDS.forEach(({ bass, notes }, bar) => {
    const t = bar * 4 * BEAT;
    note(bass, t, 2.2, 0.5, 0, [1, 0.4, 0.15], 0.01);
    notes.forEach((m, i) => note(m, t, 2.8, 0.13, (i - 1.5) * 0.35, [1, 0.25, 0.08], 0.25));
    ARPEGGIO.forEach((index, step) => {
      const pan = step % 2 ? 0.35 : -0.35;
      note(notes[index] + 12, t + (step * BEAT) / 2, 1.1, 0.22, pan, [1, 0.5, 0.25, 0.12], 0.004);
    });
  });

  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const scale = (0.8 * 32767) / peak;
  const pcm = new Int16Array(length * 2);
  for (let i = 0; i < length; i++) {
    pcm[2 * i] = Math.round(left[i] * scale);
    pcm[2 * i + 1] = Math.round(right[i] * scale);
  }
  return pcm;
}
