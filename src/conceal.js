// What a player does with samples it knows are wrong.

export const CONCEAL_MODES = {
  mute: 'Mute uncorrectable',
  interpolate: 'Linear interpolation',
  hold: 'Hold previous sample',
};

/**
 * @param {Int16Array} pcm interleaved stereo
 * @param {Uint8Array} bad one flag per value in pcm
 * @param {'mute'|'interpolate'|'hold'} mode
 * @returns {Int16Array} a repaired copy
 */
export function conceal(pcm, bad, mode = 'interpolate') {
  if (!Object.hasOwn(CONCEAL_MODES, mode)) throw new RangeError(`unknown conceal mode: ${mode}`);
  const out = Int16Array.from(pcm);
  for (let channel = 0; channel < 2; channel++) {
    let last = 0; // last good value
    for (let i = channel; i < pcm.length; i += 2) {
      if (!bad[i]) {
        last = pcm[i];
        continue;
      }
      let end = i;
      while (end < pcm.length && bad[end]) end += 2;
      const next = end < pcm.length ? pcm[end] : 0;
      const gap = (end - i) / 2 + 1;
      for (let k = i, n = 1; k < end; k += 2, n++) {
        if (mode === 'mute') out[k] = 0;
        else if (mode === 'hold') out[k] = last;
        else out[k] = Math.round(last + ((next - last) * n) / gap);
      }
      i = end - 2;
    }
  }
  return out;
}

/** Longest run of consecutive bad samples on either channel. */
export function longestGap(bad) {
  let longest = 0;
  for (let channel = 0; channel < 2; channel++) {
    let run = 0;
    for (let i = channel; i < bad.length; i += 2) {
      run = bad[i] ? run + 1 : 0;
      if (run > longest) longest = run;
    }
  }
  return longest;
}
