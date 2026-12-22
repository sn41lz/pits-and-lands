// Renders decoder output as a standalone SVG. Everything drawn here is measured:
// the coloured marks come from mapDisc(), the waveforms from play().

import { STATUS } from './player.js';
import { conceal } from './conceal.js';
import { framesPerTurn, DISC_RADIUS, HOLE_RADIUS, INNER_RADIUS, OUTER_RADIUS } from './geometry.js';
import { SAMPLE_RATE } from './wav.js';

export const COLORS = {
  background: '#f6f4ef',
  disc: '#e2dfd6',
  line: '#a39d8f',
  text: '#161614',
  muted: '#5f5b51',
  wave: '#33322d',
  [STATUS.C1_FIXED]: '#19756a',
  [STATUS.C2_FIXED]: '#c98200',
  [STATUS.LOST]: '#c92f1c',
};

const WIDTH = 1200;
const HEIGHT = 640;
const FONT = 'font-family="ui-sans-serif, -apple-system, \'Segoe UI\', Helvetica, Arial, sans-serif"';
const n = (x) => Number(x.toFixed(2));
const escape = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const SERIF = 'Georgia, \'Times New Roman\', serif';
const text = (x, y, content, { size = 15, fill = COLORS.text, weight = 400, family } = {}) =>
  `<text x="${n(x)}" y="${n(y)}" font-size="${size}" fill="${fill}" font-weight="${weight}"${family ? ` font-family="${family}"` : ''}>${escape(content)}</text>`;

/** Consecutive frames with the same verdict, as [status, first, end). */
export function statusRuns(status) {
  const runs = [];
  for (let i = 0; i < status.length;) {
    let end = i + 1;
    while (end < status.length && status[end] === status[i]) end++;
    if (status[i] !== STATUS.CLEAN) runs.push([status[i], i, end]);
    i = end;
  }
  return runs;
}

function discMap(rings, listen, cx, cy, scale, ringStep) {
  const parts = [
    `<circle cx="${cx}" cy="${cy}" r="${n(DISC_RADIUS * scale)}" fill="${COLORS.disc}" stroke="${COLORS.line}"/>`,
    `<circle cx="${cx}" cy="${cy}" r="${n(OUTER_RADIUS * scale)}" fill="none" stroke="${COLORS.line}"/>`,
    `<circle cx="${cx}" cy="${cy}" r="${n(INNER_RADIUS * scale)}" fill="none" stroke="${COLORS.line}"/>`,
    `<circle cx="${cx}" cy="${cy}" r="${n(HOLE_RADIUS * scale)}" fill="${COLORS.background}" stroke="${COLORS.line}"/>`,
  ];
  for (const { radius } of listen) {
    parts.push(`<circle cx="${cx}" cy="${cy}" r="${n(radius * scale)}" fill="none" stroke="${COLORS.muted}" stroke-dasharray="2 5"/>`);
  }
  const paths = { [STATUS.C1_FIXED]: '', [STATUS.C2_FIXED]: '', [STATUS.LOST]: '' };
  for (const { radius, status } of rings) {
    const r = radius * scale;
    const perFrame = (2 * Math.PI) / framesPerTurn(radius);
    for (const [kind, from, to] of statusRuns(status)) {
      const a = from * perFrame;
      const b = Math.min(to * perFrame, a + 2 * Math.PI - 1e-3);
      const at = (t) => `${n(cx + r * Math.cos(t))} ${n(cy + r * Math.sin(t))}`;
      paths[kind] += `M${at(a)}A${n(r)} ${n(r)} 0 ${b - a > Math.PI ? 1 : 0} 1 ${at(b)}`;
    }
  }
  for (const [kind, d] of Object.entries(paths)) {
    if (d) parts.push(`<path d="${d}" fill="none" stroke="${COLORS[kind]}" stroke-width="${n(ringStep * scale + 0.4)}"/>`);
  }
  return parts.join('\n');
}

function wavePanel({ label, radius, result }, x, y, width, height, seconds) {
  const { stats, bad, pcm } = result;
  const heard = conceal(pcm, bad, 'mute');
  const samples = Math.min(Math.round(seconds * SAMPLE_RATE), pcm.length / 2);
  let peak = 1;
  for (let i = 0; i < samples; i++) peak = Math.max(peak, Math.abs(heard[2 * i]));
  const mid = y + 62 + (height - 62) / 2;
  const half = (height - 62) / 2;
  let top = '';
  let bottom = '';
  let gaps = '';
  for (let px = 0; px < width; px++) {
    let lo = Infinity;
    let hi = -Infinity;
    let lost = false;
    const end = Math.max(Math.floor((px * samples) / width) + 1, Math.floor(((px + 1) * samples) / width));
    for (let i = Math.floor((px * samples) / width); i < end && i < samples; i++) {
      lo = Math.min(lo, heard[2 * i]);
      hi = Math.max(hi, heard[2 * i]);
      if (bad[2 * i]) lost = true;
    }
    top += `${px ? 'L' : 'M'}${n(x + px)} ${n(mid - (hi / peak) * half - 0.4)}`;
    bottom = `L${n(x + px)} ${n(mid - (lo / peak) * half + 0.4)}${bottom}`;
    if (lost) gaps += `M${n(x + px + 0.5)} ${n(mid - half)}V${n(mid + half)}`;
  }
  const lost = stats.lostSamples;
  const verdict = lost
    ? `${lost.toLocaleString('en-US')} of ${stats.totalSamples.toLocaleString('en-US')} samples lost`
    : stats.c1Failed + stats.c1Fixed ? 'Every sample recovered' : 'Nothing to repair';
  return [
    text(x, y + 16, `${label}, read at ${radius} mm`, { size: 19, weight: 600 }),
    text(x, y + 42, verdict, { size: 16, fill: lost ? COLORS[STATUS.LOST] : COLORS[STATUS.C1_FIXED] }),
    gaps && `<path d="${gaps}" stroke="${COLORS[STATUS.LOST]}" stroke-opacity="0.55" stroke-width="1.2"/>`,
    `<path d="${top}${bottom}Z" fill="${COLORS.wave}"/>`,
  ].filter(Boolean).join('\n');
}

/**
 * @param {object} figure
 * @param {string} figure.title
 * @param {string} figure.subtitle
 * @param {{radius: number, status: Uint8Array}[]} figure.rings from mapDisc
 * @param {number} figure.ringStep spacing between rings in mm
 * @param {{label: string, radius: number, result: object}[]} figure.panels from play
 */
export function renderSvg({ title, subtitle, rings, ringStep, panels }) {
  const shown = panels.slice(0, 2);
  const seconds = Math.min(1, ...shown.map((p) => p.result.pcm.length / 2 / SAMPLE_RATE));
  const x = 650;
  const panelHeight = 190;
  const legend = [
    [STATUS.C1_FIXED, 'Fixed by C1'],
    [STATUS.C2_FIXED, 'C1 gave up, C2 fixed it'],
    [STATUS.LOST, 'Lost'],
  ];
  let legendX = x;
  const legendParts = legend.map(([kind, label]) => {
    const part = `<rect x="${legendX}" y="591" width="12" height="12" fill="${COLORS[kind]}"/>${text(legendX + 19, 602, label, { size: 14, fill: COLORS.muted })}`;
    legendX += 50 + label.length * 7.2;
    return part;
  });
  const alt = `${title}. ${shown.map((p) => `${p.label}: ${p.result.stats.lostSamples} samples lost`).join('. ')}.`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escape(alt)}" ${FONT}>
<rect x="0.5" y="0.5" width="${WIDTH - 1}" height="${HEIGHT - 1}" fill="${COLORS.background}" stroke="#d4cfc3"/>
${discMap(rings, panels, 310, 320, 4.75, ringStep)}
${text(x, 58, title, { size: 30, family: SERIF })}
${text(x, 86, subtitle, { size: 15, fill: COLORS.muted })}
${shown.map((p, i) => wavePanel(p, x, 116 + i * (panelHeight + 36), 500, panelHeight, seconds)).join('\n')}
${text(x, 562, `Decoded audio, first ${seconds.toFixed(seconds < 1 ? 2 : 0)} s, left channel, lost samples muted.`, { size: 14, fill: COLORS.muted })}
${legendParts.join('\n')}
</svg>
`;
}
