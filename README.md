# pits-and-lands

**Scratch a virtual CD and hear exactly when the error correction gives up.**

### [▶ Try the live demo](https://sn41lz.github.io/pits-and-lands/)

![Two scratches of the same size on a CD. The radial one loses no samples. The tangential one loses 43,836 of 705,600.](assets/radial-vs-tangential.svg)

Both scratches are 20 mm long and 0.5 mm wide. The one that points at the hub does no audible harm. The one that follows the track destroys 6% of the music on the turns it hits. That is why you wipe a CD from the centre outwards, never in circles.

The figure is decoder output, not an illustration. `npm run figure` regenerates it.

## Run it locally

You need [Node.js](https://nodejs.org) 20 or later. There is nothing to install.

```sh
npm start
```

Open <http://localhost:8080>, press Play and drag across the disc. You can also:

- load a preset: fingerprint, disc rot, drilled holes and more
- move the laser to another radius
- switch between muting, interpolating and holding lost samples
- point at the disc to see its pits, and the laser signal they produce
- drop in your own audio file, which stays in your browser

## Why direction matters

A CD stores music on one spiral track, 1.6 µm from turn to turn and over 5 km long. Bytes are grouped into frames, each about 0.18 mm of track.

Two Reed-Solomon codes protect them:

1. **C1** checks each 32-byte frame. It fixes small errors and flags frames that are beyond repair.
2. **C2** works on 28 bytes taken from 28 different frames, spread over 109 frames of track. It can fill in 4 flagged bytes per word.

Because of that spreading, C2 can rebuild up to **15 consecutive lost frames: 3,840 bits, or 2.7 mm of track**.

A radial scratch crosses thousands of turns but takes only half a millimetre from each. A tangential scratch takes 20 mm from one turn, far past the limit.

There is a second line of defence. Neighbouring samples are stored far apart, so when correction fails the player usually still has the samples on either side and can interpolate. This works for gaps up to about 8.5 mm. To hear it, pick **Drilled holes**, choose the 4 mm hole and switch between *Linear interpolation* and *Mute uncorrectable*.

## Command line

```sh
node cli.mjs --preset radial-vs-tangential --out-wav out/demo.wav --out-svg out/demo.svg
node cli.mjs --in-wav song.wav --preset rot --conceal mute --out-wav out/rotten.wav
node cli.mjs --scratch=-10,40,10,40,1 --radius 40.4 --json
```

The first command writes one WAV per scratch. Run `node cli.mjs --help` for all options.

## What is simulated

| Stage | Model |
|---|---|
| Error correction | Reed-Solomon (32,28) and (28,24) over GF(2⁸), polynomial 0x11D, decoding errors and erasures |
| Interleaving | CIRC delay lines (4-frame steps up to 108), sample scrambling, inverted parity |
| Modulation | Eight-to-fourteen table, merging bits, 588-bit frames with sync |
| Geometry | Archimedean spiral, 1.6 µm pitch, 25 to 58 mm radius, 1.3 m/s |
| Optics | Gaussian spot for a 780 nm laser at NA 0.45, white noise, slicing at zero |
| Damage | Shapes that remove some or all of the laser signal, applied along the track |
| Built-in audio | Opening 4 bars of J. S. Bach's Cello Suite No. 1 (BWV 1007, public domain), synthesized via damped Karplus-Strong string modeling |

## What is not

- **Not checked against a real disc.** The tests confirm that the codes, run lengths and burst limits behave as published. Nobody has compared the output with a real player.
- **Your audio repeats across the disc.** Eight seconds of sound fill a ring only about 0.07 mm wide, so the loop tiles the whole surface.
- **Tracking is perfect.** Real players lose their place and skip. This one never does, so you hear the limit of the error correction alone.
- **Scratch width means the width of the lost signal.** Real scratches sit on the surface, 1.2 mm above the data, where the beam is wide. A thin hairline there does much less harm.
- **Decoding strategy varies between players.** The standard defines the code, not how hard a decoder must try. Here, C1 accepts up to 2 errors or 3 erasures, and C2 up to 4 erasures.
- **The noise level is a choice**, not a measurement, and the subcode channel is left empty.
- **The rainbow is decoration.**

## Tests

```sh
npm test
```

The tests cover the field arithmetic, every correctable mix of errors and erasures, the run-length limits, lossless round trips, the exact burst limit and the outcome of each preset.

## Use it as a library

```js
import { DamageMap, encodeCirc, frameAtRadius, play, synthLoop, tangentialScratch } from './src/index.js';

const disc = encodeCirc(synthLoop());
const damage = new DamageMap([tangentialScratch(40, 0, 5)]); // radius, angle, length
const { stats } = play(disc, { startFrame: frameAtRadius(40), frames: 7350, damage });
console.log(stats.lostSamples);
```

The code in `src/` is plain JavaScript with no dependencies. It runs unchanged in browsers and Node.

## License

[MIT](LICENSE) © Sergi Espí Zamora
