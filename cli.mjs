#!/usr/bin/env node
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, parse, join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  PRESETS, CONCEAL_MODES, DamageMap, INNER_RADIUS, OUTER_RADIUS, conceal, decodeWav,
  encodeCirc, encodeWav, frameAtRadius, longestGap, mapDisc, play, renderSvg, synthLoop,
} from './src/index.js';

const RING_STEP = 0.25;

const HELP = `Scratch a virtual CD and decode what is left.

Usage: node cli.mjs [options]

  --preset <name>    ${Object.keys(PRESETS).join(', ')}
                     (default: radial-vs-tangential)
  --scratch <spec>   add a straight scratch: x1,y1,x2,y2[,width] in mm from the
                     centre. Repeatable. Without --preset, starts from a clean disc.
  --radius <mm>      where the laser reads, ${INNER_RADIUS} to ${OUTER_RADIUS} (default: set by the preset)
  --conceal <mode>   ${Object.keys(CONCEAL_MODES).join(', ')} (default: interpolate)
  --in-wav <file>    audio to put on the disc (default: built-in synth loop)
  --out-wav <file>   write the decoded audio. Presets with two listening
                     positions write two files, e.g. out-radial.wav
  --out-svg <file>   write the error map
  --seed <n>         noise seed (default: 1)
  --json             print statistics as JSON
  -h, --help         show this help
`;

class UsageError extends Error {}

function number(value, name, min = -Infinity, max = Infinity) {
  const x = Number(value);
  if (value.trim() === '' || !Number.isFinite(x) || x < min || x > max) {
    throw new UsageError(`${name}: "${value}" is not a number${min > -Infinity ? ` from ${min} to ${max}` : ''}`);
  }
  return x;
}

function parseScratch(spec) {
  const values = spec.split(',').map((v) => number(v, '--scratch'));
  if (values.length < 4 || values.length > 5) throw new UsageError('--scratch needs x1,y1,x2,y2[,width]');
  const [x1, y1, x2, y2, width = 0.5] = values;
  if (width <= 0) throw new UsageError('--scratch width must be positive');
  return { type: 'stroke', points: [[x1, y1], [x2, y2]], width, severity: 1 };
}

function readOptions() {
  try {
    return parseArgs({
      options: {
        preset: { type: 'string' },
        scratch: { type: 'string', multiple: true, default: [] },
        radius: { type: 'string' },
        conceal: { type: 'string', default: 'interpolate' },
        'in-wav': { type: 'string' },
        'out-wav': { type: 'string' },
        'out-svg': { type: 'string' },
        seed: { type: 'string', default: '1' },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    }).values;
  } catch (error) {
    throw new UsageError(error.message);
  }
}

async function save(path, content) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

async function main() {
  const args = readOptions();
  if (args.help) return void process.stdout.write(HELP);

  const name = args.preset ?? (args.scratch.length ? 'clean' : 'radial-vs-tangential');
  if (!Object.hasOwn(PRESETS, name)) throw new UsageError(`unknown preset "${name}"`);
  if (!Object.hasOwn(CONCEAL_MODES, args.conceal)) throw new UsageError(`unknown conceal mode "${args.conceal}"`);
  const preset = PRESETS[name];
  const scratches = args.scratch.map(parseScratch);
  const seed = number(args.seed, '--seed');
  const listen = args.radius === undefined
    ? preset.listen
    : [{ label: preset.label, radius: number(args.radius, '--radius', INNER_RADIUS, OUTER_RADIUS) }];

  const source = args['in-wav'] ? decodeWav(new Uint8Array(await readFile(args['in-wav']))) : synthLoop();
  const programme = encodeCirc(source);
  const damage = new DamageMap([...preset.shapes(), ...scratches]);

  const panels = listen.map(({ label, radius }) => ({
    label,
    radius,
    result: play(programme, { startFrame: frameAtRadius(radius), frames: programme.frames, damage, seed }),
  }));

  const written = [];
  if (args['out-wav']) {
    for (const { label, result } of panels) {
      const { dir, name: base, ext } = parse(args['out-wav']);
      const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const path = panels.length > 1 ? join(dir, `${base}-${slug}${ext}`) : args['out-wav'];
      await save(path, encodeWav(conceal(result.pcm, result.bad, args.conceal)));
      written.push(path);
    }
  }
  if (args['out-svg']) {
    const rings = mapDisc(programme, damage, { rMin: INNER_RADIUS, rMax: OUTER_RADIUS, step: RING_STEP, seed });
    await save(args['out-svg'], renderSvg({
      title: preset.label,
      subtitle: scratches.length ? `Plus ${scratches.length} custom scratch(es).` : preset.blurb,
      rings, ringStep: RING_STEP, panels,
    }));
    written.push(args['out-svg']);
  }

  const report = panels.map(({ label, radius, result }) => ({
    label, radius, ...result.stats, longestGap: longestGap(result.bad),
  }));
  if (args.json) return void console.log(JSON.stringify({ preset: name, results: report, written }, null, 2));
  for (const r of report) {
    console.log(`${r.label} (laser at ${r.radius} mm, ${(r.frames / 7350).toFixed(1)} s of audio)`);
    console.log(`  C1 words repaired      ${r.c1Fixed}`);
    console.log(`  C1 words given up      ${r.c1Failed}`);
    console.log(`  C2 words repaired      ${r.c2Fixed}`);
    console.log(`  C2 words given up      ${r.c2Failed}`);
    console.log(`  samples lost           ${r.lostSamples} of ${r.totalSamples}`);
    console.log(`  longest gap            ${r.longestGap} samples`);
    console.log(`  wrong but undetected   ${r.silentErrors}`);
  }
  for (const path of written) console.log(`wrote ${path}`);
}

main().catch((error) => {
  console.error(`error: ${error.message}`);
  if (error instanceof UsageError) console.error('Run with --help for usage.');
  process.exitCode = error instanceof UsageError ? 2 : 1;
});
