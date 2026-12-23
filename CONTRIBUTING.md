# Contributing to `pits-and-lands`

Thanks for your interest in improving `pits-and-lands`!

## Development setup

Requires Node.js 20+ (zero runtime or dev dependencies):

```sh
git clone https://github.com/sn41lz/pits-and-lands.git
cd pits-and-lands
npm test
npm start
```

## Regenerating the README figure

If you change the default audio loop, damage presets, or SVG renderer, regenerate `assets/radial-vs-tangential.svg` with:

```sh
npm run figure
```

## Pull request guidelines

- Keep the core library (`src/`) dependency-free ESM so it runs identically in browsers and Node.js.
- Add or update unit tests in `test/` and verify `npm test` passes completely.
- Any change to Reed-Solomon, CIRC, or EFM logic should cite the relevant ECMA-130 / IEC 60908 section and include a deterministic test vector.
