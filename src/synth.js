// Deterministic 8-second acoustic cello/lute loop with no external audio files:
// J. S. Bach, Cello Suite No. 1 in G major (BWV 1007), Prelude, bars 1-4 (public domain).
// Synthesized with a damped Karplus-Strong string model + simple body resonance and room reflection.

import { SAMPLE_RATE } from './wav.js';

const LOOP_SECONDS = 8;

// Opening 4 bars of BWV 1007 Prelude (64 sixteenth notes across 8 seconds -> 120 BPM).
// Each bar repeats its 8-note arpeggio figure twice over the open G2 pedal.
const BARS = [
  [43, 50, 59, 57, 59, 50, 59, 50], // Bar 1: G2 D3 B3 A3 B3 D3 B3 D3 (G major)
  [43, 52, 60, 59, 60, 52, 60, 52], // Bar 2: G2 E3 C4 B3 C4 E3 C4 E3 (C/G)
  [43, 54, 60, 59, 60, 54, 60, 54], // Bar 3: G2 F#3 C4 B3 C4 F#3 C4 F#3 (D7/G)
  [43, 55, 59, 57, 59, 55, 59, 55], // Bar 4: G2 G3 B3 A3 B3 G3 B3 G3 (G major)
];

const midiToHz = (midi) => 440 * 2 ** ((midi - 69) / 12);

// Deterministic xorshift32 for repeatable string excitation noise.
function makeRng(seed) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) / 0x100000000) * 2 - 1;
  };
}

// Karplus-Strong plucked/bowed string burst with warm low-pass body filter.
function renderString(midi, seconds, brightness, rng) {
  const count = Math.round(seconds * SAMPLE_RATE);
  const period = Math.max(8, Math.round(SAMPLE_RATE / midiToHz(midi)));
  const ring = new Float64Array(period);

  // Warm excitation: smoothed noise + fundamental + 2nd harmonic (less metallic than raw white noise).
  let prev = 0;
  for (let i = 0; i < period; i++) {
    const raw = rng();
    prev = 0.65 * prev + 0.35 * raw;
    const phase = (2 * Math.PI * i) / period;
    ring[i] = 0.55 * prev + 0.35 * Math.sin(phase) + 0.18 * Math.sin(2 * phase);
  }
  // Remove DC offset from the initial wavetable.
  let mean = 0;
  for (let i = 0; i < period; i++) mean += ring[i];
  mean /= period;
  for (let i = 0; i < period; i++) ring[i] -= mean;

  const out = new Float64Array(count);
  const decay = midi < 48 ? 0.9986 : 0.9972;
  const attackSamples = Math.round(0.012 * SAMPLE_RATE);
  const releaseStart = Math.round(count * 0.82);

  let idx = 0;
  let bodyLp = 0;
  for (let i = 0; i < count; i++) {
    const next = (idx + 1) % period;
    const sample = ring[idx];
    // Damped two-point average on the string delay line.
    ring[idx] = decay * (brightness * sample + (1 - brightness) * ring[next]);
    idx = next;

    // Gentle wooden body low-pass smoothing.
    bodyLp = 0.55 * bodyLp + 0.45 * sample;

    let env = 1;
    if (i < attackSamples) env = i / attackSamples;
    else if (i > releaseStart) env = 1 - (i - releaseStart) / (count - releaseStart);
    out[i] = bodyLp * env;
  }
  return out;
}

export function synthLoop() {
  const length = LOOP_SECONDS * SAMPLE_RATE;
  const left = new Float64Array(length);
  const right = new Float64Array(length);
  const rng = makeRng(0x1717b4c4);

  const stepSeconds = LOOP_SECONDS / 64; // 0.125 s per sixteenth note

  for (let bar = 0; bar < 4; bar++) {
    const figure = BARS[bar];
    for (let rep = 0; rep < 2; rep++) {
      for (let step = 0; step < 8; step++) {
        const midi = figure[step];
        const globalStep = bar * 16 + rep * 8 + step;
        const startSample = Math.round(globalStep * stepSeconds * SAMPLE_RATE);

        const isPedal = step === 0;
        const isAccent = step === 2 || step === 4;
        const dur = isPedal ? 1.05 : isAccent ? 0.58 : 0.42;
        const gain = isPedal ? 1.0 : isAccent ? 0.68 : 0.52;
        const brightness = isPedal ? 0.48 : isAccent ? 0.58 : 0.52;
        // Subtle stereo spread: low pedal centered, upper notes gently placed across the soundstage.
        const pan = isPedal ? 0 : ((midi - 54) / 14) * 0.28;

        const voice = renderString(midi, dur, brightness, rng);
        const lg = gain * (1 - pan);
        const rg = gain * (1 + pan);

        for (let i = 0; i < voice.length; i++) {
          const n = (startSample + i) % length;
          const v = voice[i];
          left[n] += v * lg;
          right[n] += v * rg;
        }
      }
    }
  }

  // Subtle stereo room early reflections (wrapped seamlessly around the loop).
  const tapL = Math.round(0.023 * SAMPLE_RATE);
  const tapR = Math.round(0.031 * SAMPLE_RATE);
  const dryL = left.slice();
  const dryR = right.slice();
  for (let i = 0; i < length; i++) {
    left[i] += 0.16 * dryR[(i - tapL + length) % length];
    right[i] += 0.16 * dryL[(i - tapR + length) % length];
  }

  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const scale = (0.82 * 32767) / peak;
  const pcm = new Int16Array(length * 2);
  for (let i = 0; i < length; i++) {
    pcm[2 * i] = Math.round(left[i] * scale);
    pcm[2 * i + 1] = Math.round(right[i] * scale);
  }
  return pcm;
}
