import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeWav, encodeWav } from '../src/wav.js';
import { synthLoop } from '../src/synth.js';
import { COLORS } from '../src/svg.js';
import { STATUS } from '../src/player.js';

const root = new URL('..', import.meta.url);
const cli = fileURLToPath(new URL('cli.mjs', root));
const run = (...args) => new Promise((resolve) => {
  execFile(process.execPath, [cli, ...args], { maxBuffer: 1e8 }, (error, stdout, stderr) =>
    resolve({ code: error ? error.code : 0, stdout, stderr }));
});

/** Enough of an XML check to catch unbalanced tags, bad numbers and raw ampersands. */
function assertWellFormed(svg) {
  assert.doesNotMatch(svg, /NaN|Infinity|undefined|null/);
  assert.doesNotMatch(svg, /&(?!#\d+;)/);
  const stack = [];
  for (const [, close, name, self] of svg.matchAll(/<(\/?)([a-z]+)[^>]*?(\/?)>/g)) {
    if (close) assert.equal(stack.pop(), name);
    else if (!self) stack.push(name);
  }
  assert.deepEqual(stack, []);
}

test('CLI: writes audio and figure for both listening positions', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'pits-'));
  t.after(() => rm(dir, { recursive: true }));
  const { code, stdout } = await run('--json', '--conceal', 'mute',
    '--out-wav', join(dir, 'a.wav'), '--out-svg', join(dir, 'a.svg'));
  assert.equal(code, 0);
  const [radial, tangential] = JSON.parse(stdout).results;
  assert.equal(radial.lostSamples, 0);
  assert.ok(tangential.lostSamples > 10000);
  assert.deepEqual((await readdir(dir)).sort(), ['a-radial.wav', 'a-tangential.wav', 'a.svg']);

  const original = synthLoop();
  assert.deepEqual(decodeWav(new Uint8Array(await readFile(join(dir, 'a-radial.wav')))), original);
  assert.notDeepEqual(decodeWav(new Uint8Array(await readFile(join(dir, 'a-tangential.wav')))), original);

  const svg = await readFile(join(dir, 'a.svg'), 'utf8');
  assertWellFormed(svg);
  assert.ok(svg.includes(COLORS[STATUS.LOST]) && svg.includes('Every sample recovered'));
  const committed = await readFile(new URL('assets/radial-vs-tangential.svg', root), 'utf8');
  // Not byte for byte: Math.sin and friends may differ in the last digit elsewhere.
  assertWellFormed(committed);
  const shownLoss = Number(committed.match(/([\d,]+) of [\d,]+ samples lost/)[1].replaceAll(',', ''));
  assert.ok(committed.includes('Every sample recovered'));
  assert.ok(Math.abs(shownLoss / tangential.lostSamples - 1) < 0.01, 'figure is stale: run "npm run figure"');
});

test('CLI: custom audio and a custom scratch', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'pits-'));
  t.after(() => rm(dir, { recursive: true }));
  const input = join(dir, 'in.wav');
  await writeFile(input, encodeWav(Int16Array.from({ length: 24000 }, (_, i) => (i * 37) % 9000)));
  const { code, stdout } = await run('--in-wav', input, '--scratch=-10,40,10,40,1', '--radius', '40.4', '--json');
  assert.equal(code, 0);
  assert.ok(JSON.parse(stdout).results[0].lostSamples > 0);
});

test('CLI: bad input exits 2 with a reason', async () => {
  const cases = [['--preset', 'nope'], ['--radius', '99'], ['--conceal', 'x'], ['--scratch', '1,2'], ['--bogus']];
  const results = await Promise.all(cases.map((args) => run(...args)));
  for (const { code, stderr } of results) {
    assert.equal(code, 2);
    assert.match(stderr, /^error: /);
  }
  assert.equal((await run('--in-wav', 'missing.wav')).code, 1);
});
