// Minimal RIFF/WAVE reader and writer. No dependencies, works in browsers and Node.

export const SAMPLE_RATE = 44100;

/** Write interleaved stereo 16-bit PCM. */
export function encodeWav(pcm, sampleRate = SAMPLE_RATE) {
  const bytes = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + bytes);
  const view = new DataView(buffer);
  const tag = (offset, text) => {
    for (let i = 0; i < 4; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + bytes, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // stereo
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, bytes, true);
  for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, pcm[i], true);
  return new Uint8Array(buffer);
}

const toInt16 = (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32768)));

/** Linear resampling and up/down-mixing of planar floats to CD format. */
export function toCdPcm(channels, sampleRate) {
  const [left, right = left] = channels;
  const length = Math.floor((left.length * SAMPLE_RATE) / sampleRate);
  const out = new Int16Array(length * 2);
  for (let i = 0; i < length; i++) {
    const t = (i * sampleRate) / SAMPLE_RATE;
    const a = Math.floor(t);
    const b = Math.min(a + 1, left.length - 1);
    const f = t - a;
    out[2 * i] = toInt16(left[a] + (left[b] - left[a]) * f);
    out[2 * i + 1] = toInt16(right[a] + (right[b] - right[a]) * f);
  }
  return out;
}

/** Read PCM (8/16/24/32-bit) or 32-bit float WAV and convert to CD format. */
export function decodeWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o) => String.fromCharCode(...bytes.subarray(o, o + 4));
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAV file');
  let format = null;
  for (let o = 12; o + 8 <= bytes.length;) {
    const id = tag(o);
    const size = view.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'fmt ') {
      let code = view.getUint16(body, true);
      if (code === 0xfffe && size >= 26) code = view.getUint16(body + 24, true);
      format = {
        code,
        channels: view.getUint16(body + 2, true),
        rate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      if (!format) throw new Error('WAV data before format');
      return convert(view, body, Math.min(size, bytes.length - body), format);
    }
    o = body + size + (size & 1);
  }
  throw new Error('WAV file has no audio data');
}

function convert(view, start, size, { code, channels, rate, bits }) {
  const readers = {
    '1:8': (o) => (view.getUint8(o) - 128) / 128,
    '1:16': (o) => view.getInt16(o, true) / 32768,
    '1:24': (o) => (view.getUint16(o, true) | (view.getInt8(o + 2) << 16)) / 8388608,
    '1:32': (o) => view.getInt32(o, true) / 2147483648,
    '3:32': (o) => view.getFloat32(o, true),
  };
  const read = readers[`${code}:${bits}`];
  if (!read || !channels || !rate) throw new Error(`unsupported WAV format (code ${code}, ${bits}-bit)`);
  const stride = (bits / 8) * channels;
  const length = Math.floor(size / stride);
  if (!length) throw new Error('WAV file has no audio data');
  const planar = Array.from({ length: Math.min(2, channels) }, (_, c) =>
    Float32Array.from({ length }, (_, i) => read(start + i * stride + (c * bits) / 8)),
  );
  return toCdPcm(planar, rate);
}
