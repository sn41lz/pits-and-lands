import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeCirc } from '../src/circ.js';
import { play, mapDisc, STATUS } from '../src/player.js';
import { conceal, longestGap } from '../src/conceal.js';
import { locateDamage, microscope } from '../src/microscope.js';
import { DamageMap, PRESETS, radialScratch, tangentialScratch } from '../src/damage.js';
import {
  BIT_LENGTH, DISC_FRAMES, FRAME_LENGTH, FRAMES_PER_SECOND, INNER_RADIUS, OUTER_RADIUS,
  TRACK_PITCH, arcLengthAt, frameAtRadius, framesPerTurn, pointAt, radiusAt,
} from '../src/geometry.js';
import { uniform } from '../src/prng.js';

const FRAMES = 1000;
const noise = uniform(3);
const programme = encodeCirc(
  Int16Array.from({ length: FRAMES * 12 }, () => Math.floor(noise() * 65536) - 32768),
);
const START = frameAtRadius(40);
const eraseBurst = (length, offset = 400) => play(programme, {
  startFrame: START,
  frames: FRAMES,
  eraseFrame: (f) => f >= START + offset && f < START + offset + length,
});
const listen = (shapes, radius, frames = FRAMES) => play(programme, {
  startFrame: frameAtRadius(radius), frames, damage: new DamageMap(shapes),
});

test('geometry: spiral matches the standard', () => {
  assert.equal(FRAMES_PER_SECOND, 7350);
  assert.ok(Math.abs(BIT_LENGTH * 1000 - 0.3008) < 1e-3);
  assert.ok(Math.abs(radiusAt(arcLengthAt(47)) - 47) < 1e-9);
  const turn = framesPerTurn(40) * FRAME_LENGTH;
  const s = arcLengthAt(40);
  assert.ok(Math.abs(radiusAt(s + turn) - 40 - TRACK_PITCH) < 1e-6, 'one turn moves one pitch');
  const minutes = DISC_FRAMES / FRAMES_PER_SECOND / 60;
  assert.ok(minutes > 60 && minutes < 80, `${minutes} minutes`);
  // Frames started at the same angle line up, whatever the radius.
  for (const r of [INNER_RADIUS + 1, 40, OUTER_RADIUS - 1]) {
    const { theta } = pointAt(frameAtRadius(r) * FRAME_LENGTH);
    const off = Math.abs(theta - Math.round(theta / (2 * Math.PI)) * 2 * Math.PI);
    assert.ok(off < 0.01, `angle ${off} at ${r}`);
  }
});

test('CIRC: lossless round trip with no damage, including through the loop point', () => {
  const { pcm, stats } = play(programme, { startFrame: START, frames: FRAMES * 2 + 17 });
  for (let i = 0; i < pcm.length; i++) {
    if (pcm[i] !== programme.pcm[i % programme.pcm.length]) assert.fail(`sample ${i}`);
  }
  assert.equal(stats.lostSamples + stats.silentErrors + stats.c1Fixed + stats.c1Failed, 0);
});

test('CIRC: parity is inverted, so silence is not all zeros', () => {
  const silent = encodeCirc(new Int16Array(12 * 200));
  assert.deepEqual([...new Set(silent.symbols)].sort((a, b) => a - b), [0, 255]);
});

test('burst limit: any 15 lost frames are repaired exactly, 16 are not', () => {
  // A burst of n frames spoils n + 1 C1 words. C2 sees every 4th word, and can
  // fill 4 gaps, so 16 spoiled words is the most it can survive.
  for (let offset = 400; offset < 416; offset++) {
    const { pcm, stats } = eraseBurst(15, offset);
    assert.equal(stats.lostSamples, 0);
    assert.equal(stats.silentErrors, 0);
    assert.deepEqual(pcm, programme.pcm);
    assert.ok(eraseBurst(16, offset).stats.lostSamples > 0);
  }
  const bits = 15 * 32 * 8;
  const millimetres = 15 * FRAME_LENGTH;
  assert.ok(bits > 3500 && bits < 4500, `${bits} bits`);
  assert.ok(millimetres > 2.3 && millimetres < 2.8, `${millimetres} mm`);
});

test('optical burst limit: a 2.3 mm gap along the track survives, a 3.2 mm gap does not', () => {
  const gap = (length) => listen([tangentialScratch(40, 90, length - 0.1, 0.1)], 40, 2000).stats;
  const short = gap(2.3);
  assert.ok(short.c2Fixed > 0, 'C2 had work to do');
  assert.equal(short.lostSamples + short.silentErrors, 0);
  assert.ok(gap(3.2).lostSamples > 0);
});

test('interleaving: past the correction limit, neighbouring samples still survive', () => {
  for (const length of [16, 24, 32, 40, 48]) {
    const { bad, stats } = eraseBurst(length);
    assert.ok(stats.lostSamples > 0);
    assert.equal(longestGap(bad), 1, `${length} frames, ${(length * FRAME_LENGTH).toFixed(1)} mm`);
  }
  assert.ok(longestGap(eraseBurst(70).bad) > 1);
});

test('radial vs tangential: same scratch, opposite outcome', () => {
  const radial = listen([radialScratch(40, 60, 20)], 40, 8000);
  const tangential = listen([tangentialScratch(40, 60, 20)], 40, 8000);
  assert.ok(radial.stats.c1Failed > 0, 'the radial scratch was really hit');
  assert.equal(radial.stats.lostSamples, 0);
  assert.equal(radial.stats.silentErrors, 0);
  assert.ok(tangential.stats.lostSamples > 1000);
});

test('playback is deterministic', () => {
  const run = () => listen(PRESETS.fingerprint.shapes(), 42, 3000);
  assert.deepEqual(run(), run());
});

test('presets: every one produces the outcome it advertises', () => {
  const lost = Object.fromEntries(Object.entries(PRESETS).map(([name, preset]) => [
    name,
    preset.listen.map(({ radius }) => listen(preset.shapes(), radius, 7350).stats.lostSamples),
  ]));
  assert.deepEqual(lost.clean, [0]);
  assert.deepEqual(lost.radial, [0]);
  assert.ok(lost.tangential[0] > 0);
  assert.equal(lost['radial-vs-tangential'][0], 0);
  assert.ok(lost['radial-vs-tangential'][1] > 0);
  assert.equal(lost.hole[0], 0);
  assert.ok(lost.hole[1] > 0);
  assert.ok(lost.rot[0] > lost.rot[1], `rot ${lost.rot}`);
});

test('microscope: opens on real damage for every preset and laser position', () => {
  for (const [name, preset] of Object.entries(PRESETS)) {
    const damage = new DamageMap(preset.shapes());
    for (const { radius } of preset.listen) {
      const startFrame = frameAtRadius(radius);
      const { status } = play(programme, { startFrame, frames: 58800, damage });
      const spot = locateDamage(programme, damage, { status, startFrame });
      const { misread } = microscope(programme, { ...spot, startFrame, damage });
      if (name === 'clean') assert.equal(misread, 0);
      else assert.ok(misread > 0, `${name} at ${radius} mm shows no misread bits`);
    }
  }
});

test('disc map: statuses land where the damage is', () => {
  const damage = new DamageMap([radialScratch(36, 60, 20), tangentialScratch(52, 0, 20)]);
  const rings = mapDisc(programme, damage, { rMin: 26, rMax: 57, step: 1 });
  const at = (radius) => rings.find((r) => Math.abs(r.radius - radius) < 1e-6);
  assert.equal(at(30).status.includes(STATUS.LOST), false);
  assert.equal(at(30).status.includes(STATUS.C2_FIXED), true);
  assert.equal(at(52).status.includes(STATUS.LOST), true);
  assert.equal(at(49), undefined, 'undamaged rings are skipped');
});

test('concealment: each mode fills gaps as described', () => {
  const pcm = Int16Array.from([100, -1, 999, -1, 999, -1, 400, -1]);
  const bad = Uint8Array.from([0, 0, 1, 0, 1, 0, 0, 0]);
  const left = (mode) => [...conceal(pcm, bad, mode)].filter((_, i) => i % 2 === 0);
  assert.deepEqual(left('mute'), [100, 0, 0, 400]);
  assert.deepEqual(left('hold'), [100, 100, 100, 400]);
  assert.deepEqual(left('interpolate'), [100, 200, 300, 400]);
  assert.throws(() => conceal(pcm, bad, 'magic'), RangeError);
});
