import {
  BIT_LENGTH, COLORS, CONCEAL_MODES, DISC_RADIUS, FRAMES_PER_SECOND, FRAME_LENGTH,
  HOLE_RADIUS, INNER_RADIUS, OUTER_RADIUS, PRESETS, SAMPLE_RATE, TRACK_PITCH,
  conceal, framesPerTurn, longestGap, pointAt, statusRuns, toCdPcm,
} from './src/index.js';

/** The microscope is a dark instrument on a paper page, so it has its own colours. */
const BENCH = {
  land: '#4a5058', landFocus: '#79818a', pit: '#0b0d0f', damage: '255 92 77',
  grid: '#343a41', trace: '#a5e8b5', text: '#ffffff',
};

const $ = (id) => document.getElementById(id);
const MAX_SECONDS = 30;
const MAP_STEP = 0.25;

const state = {
  shapes: PRESETS['radial-vs-tangential'].shapes(),
  preset: 'radial-vs-tangential',
  radius: PRESETS['radial-vs-tangential'].listen[0].radius,
  mode: 'interpolate',
  reading: null, // latest reply to "listen"
  rings: [],
  drawing: null,
  probe: null, // microscope position, { radius, theta }
};

// ---------------------------------------------------------------- worker

const worker = new Worker(new URL('worker.js', import.meta.url), { type: 'module' });
const waiting = new Map();
let nextId = 0;
worker.onmessage = ({ data: { id, result, error } }) => {
  const { resolve, reject } = waiting.get(id);
  waiting.delete(id);
  if (error) reject(new Error(error));
  else resolve(result);
};
worker.onerror = () => { $('busy').textContent = 'Could not start the decoder. Use a recent browser, served over HTTP.'; };

function ask(type, payload = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, type, ...payload });
  });
}

/** Run a job now, or once more after the current run if asked again meanwhile. */
function latest(job) {
  let running = false;
  let again = false;
  return async function run() {
    if (running) { again = true; return; }
    running = true;
    try {
      do { again = false; await job(); } while (again);
    } catch (error) {
      $('busy').textContent = error.message;
    } finally {
      running = false;
    }
  };
}

const updateReading = latest(async () => {
  state.reading = await ask('listen', { shapes: state.shapes, radius: state.radius });
  $('play').disabled = false;
  $('busy').textContent = '';
  state.probe ??= state.reading.spot;
  drawDisc();
  showReading();
  updateSound();
  updateScope();
});

const updateMap = latest(async () => {
  const { rings } = await ask('map', { shapes: state.shapes, step: MAP_STEP });
  state.rings = rings;
  paintDisc();
});

const updateScope = latest(async () => {
  if (!state.probe || !state.reading) return;
  const { radius, theta } = state.probe;
  const view = await ask('inspect', {
    shapes: state.shapes, radius, theta, startFrame: state.reading.startFrame,
  });
  drawScope(view);
});

function damageChanged() {
  updateReading();
  updateMap();
}

// ---------------------------------------------------------------- sound

let audio = null;
let voice = null; // { source, gain, startedAt, duration }

const playing = () => voice !== null;
const position = () => (voice ? (audio.currentTime - voice.startedAt) % voice.duration : 0);

function silence() {
  if (!voice) return;
  const { source, gain } = voice;
  gain.gain.setTargetAtTime(0, audio.currentTime, 0.006);
  source.stop(audio.currentTime + 0.05);
  voice = null;
}

function startSound(at) {
  const { pcm, bad } = state.reading;
  const fixed = conceal(pcm, bad, state.mode);
  const buffer = audio.createBuffer(2, fixed.length / 2, SAMPLE_RATE);
  for (let c = 0; c < 2; c++) {
    const channel = buffer.getChannelData(c);
    for (let i = 0; i < channel.length; i++) channel[i] = fixed[2 * i + c] / 32768;
  }
  silence();
  const source = new AudioBufferSourceNode(audio, { buffer, loop: true });
  const gain = new GainNode(audio, { gain: 0 });
  source.connect(gain).connect(audio.destination);
  const offset = at % buffer.duration;
  gain.gain.setTargetAtTime(0.9, audio.currentTime, 0.006);
  source.start(0, offset);
  voice = { source, gain, startedAt: audio.currentTime - offset, duration: buffer.duration };
}

function updateSound() {
  if (playing()) startSound(position());
}

async function getAudio() {
  audio ??= new AudioContext({ sampleRate: SAMPLE_RATE });
  if (audio.state === 'suspended') await audio.resume();
  return audio;
}

$('play').addEventListener('click', async () => {
  if (playing()) silence();
  else {
    await getAudio();
    startSound(0);
  }
  $('play').textContent = playing() ? 'Stop' : 'Play';
  animate();
});

async function loadFile(file) {
  if (!file) return;
  $('busy').textContent = `Reading ${file.name}…`;
  try {
    const context = await getAudio();
    const decoded = await context.decodeAudioData(await file.arrayBuffer());
    const keep = Math.min(decoded.length, MAX_SECONDS * decoded.sampleRate);
    const channels = Array.from({ length: Math.min(2, decoded.numberOfChannels) }, (_, c) =>
      decoded.getChannelData(c).subarray(0, keep));
    await ask('load', { pcm: toCdPcm(channels, decoded.sampleRate) });
    $('file-note').textContent = `On the disc: ${file.name}. Nothing was uploaded.`;
    damageChanged();
  } catch {
    $('busy').textContent = `Could not read ${file.name} as audio.`;
  }
}

$('file').addEventListener('change', (event) => loadFile(event.target.files[0]));
addEventListener('dragover', (event) => { event.preventDefault(); document.body.classList.add('dropping'); });
addEventListener('dragleave', (event) => { if (!event.relatedTarget) document.body.classList.remove('dropping'); });
addEventListener('drop', (event) => {
  event.preventDefault();
  document.body.classList.remove('dropping');
  loadFile(event.dataTransfer.files[0]);
});

// ---------------------------------------------------------------- controls

function choices(container, options, isActive, onPick) {
  container.replaceChildren(...options.map(({ value, label }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-pressed', isActive(value));
    button.addEventListener('click', () => onPick(value));
    return button;
  }));
}

function showControls() {
  choices($('presets'), Object.entries(PRESETS).filter(([key]) => key !== 'clean')
    .map(([value, { label }]) => ({ value, label })), (v) => v === state.preset, pickPreset);
  choices($('conceal'), Object.entries(CONCEAL_MODES).map(([value, label]) => ({ value, label })),
    (v) => v === state.mode, (mode) => {
      state.mode = mode;
      showControls();
      if (state.reading) { showReading(); updateSound(); }
    });
  const listen = PRESETS[state.preset]?.listen ?? [];
  $('listen').hidden = listen.length < 2;
  choices($('listen'), listen.map(({ label, radius }) => ({ value: radius, label })),
    (r) => r === state.radius, moveLaser);
  $('blurb').textContent = PRESETS[state.preset]?.blurb ?? 'Your own scratches.';
  $('radius').value = state.radius;
  $('radius-out').textContent = `${state.radius.toFixed(1)} mm`;
}

function pickPreset(name) {
  state.preset = name;
  state.shapes = PRESETS[name].shapes();
  state.radius = PRESETS[name].listen[0].radius;
  state.probe = null;
  showControls();
  paintDisc();
  damageChanged();
}

function moveLaser(radius) {
  state.radius = radius;
  state.probe = null;
  showControls();
  drawDisc();
  updateReading();
}

$('radius').addEventListener('input', (event) => moveLaser(Number(event.target.value)));
$('width').addEventListener('input', (event) => {
  $('width-out').textContent = `${Number(event.target.value).toFixed(1)} mm`;
});
$('clear').addEventListener('click', () => {
  state.preset = 'clean';
  state.shapes = [];
  state.rings = [];
  state.probe = null;
  showControls();
  paintDisc();
  damageChanged();
});

function showReading() {
  const { stats, bad } = state.reading;
  const lost = stats.lostSamples;
  const gap = longestGap(bad);
  const verdict = $('verdict');
  verdict.className = lost ? 'bad' : 'good';
  if (lost) {
    const share = (100 * lost) / stats.totalSamples;
    verdict.textContent = `${share < 0.1 ? 'Under 0.1' : share.toFixed(1)}% of samples lost`;
  } else {
    verdict.textContent = stats.c1Failed + stats.c1Fixed
      ? 'Damaged, but every sample recovered' : 'Nothing to repair on this ring';
  }
  const rows = [
    ['C1 words repaired', stats.c1Fixed],
    ['C2 words repaired', stats.c2Fixed],
    ['Longest gap', gap ? `${gap.toLocaleString()} sample${gap > 1 ? 's' : ''}` : 'none'],
    ['C1 words given up', stats.c1Failed],
    ['C2 words given up', stats.c2Failed],
    ['Wrong but undetected', stats.silentErrors],
  ];
  $('stats').replaceChildren(...rows.map(([name, value]) => {
    const cell = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = name;
    dd.textContent = value.toLocaleString();
    cell.replaceChildren(dt, dd);
    return cell;
  }));
  drawWave();
}

// ---------------------------------------------------------------- drawing

/** Size a canvas to its CSS box and return a context in CSS pixels. */
function prepare(canvas) {
  const { clientWidth: width, clientHeight: height } = canvas;
  const ratio = devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const g = canvas.getContext('2d');
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, width, height);
  return { g, width, height };
}

const disc = $('disc');
const still = document.createElement('canvas'); // everything that does not move

/** Repaint the parts of the disc that only change with the damage. */
function paintDisc() {
  const ratio = devicePixelRatio || 1;
  const size = disc.clientWidth;
  still.width = still.height = Math.round(size * ratio);
  const g = still.getContext('2d');
  const scale = (still.width / 2 - 2) / DISC_RADIUS;
  g.setTransform(scale, 0, 0, scale, still.width / 2, still.height / 2);
  const circle = (r) => { g.beginPath(); g.arc(0, 0, r, 0, 2 * Math.PI); };

  circle(DISC_RADIUS);
  g.fillStyle = COLORS.disc;
  g.fill();

  // Decorative sheen, not a diffraction calculation.
  const sheen = g.createConicGradient(-0.6, 0, 0);
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const glow = Math.max(0, Math.cos(4 * Math.PI * t)) ** 3;
    sheen.addColorStop(t, `hsl(${(t * 2 % 1) * 320} 65% 62% / ${0.04 + 0.26 * glow})`);
  }
  circle(OUTER_RADIUS);
  g.fillStyle = sheen;
  g.fill();

  g.lineWidth = 0.2;
  g.strokeStyle = COLORS.line;
  circle(DISC_RADIUS); g.stroke();
  circle(OUTER_RADIUS); g.stroke();
  circle(INNER_RADIUS);
  g.fillStyle = '#ece9e1';
  g.fill();
  g.stroke();

  for (const { radius, status } of state.rings) {
    const perFrame = (2 * Math.PI) / framesPerTurn(radius);
    g.lineWidth = MAP_STEP * 1.15;
    for (const [kind, from, to] of statusRuns(status)) {
      g.beginPath();
      g.arc(0, 0, radius, from * perFrame, to * perFrame);
      g.strokeStyle = COLORS[kind];
      g.stroke();
    }
  }

  g.globalCompositeOperation = 'destination-out';
  circle(HOLE_RADIUS);
  g.fill();
  g.globalCompositeOperation = 'source-over';
  g.lineWidth = 0.2;
  g.strokeStyle = COLORS.line;
  g.stroke();
  drawDisc();
}

function drawDisc() {
  const { g, width } = prepare(disc);
  g.drawImage(still, 0, 0, width, width);
  const scale = (width / 2 - 2) / DISC_RADIUS;
  g.translate(width / 2, width / 2);
  g.scale(scale, scale);

  if (state.drawing) {
    g.beginPath();
    for (const [x, y] of state.drawing.points) g.lineTo(x, y);
    g.lineWidth = Math.max(state.drawing.width, 0.4);
    g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = COLORS.text;
    g.stroke();
  }

  g.beginPath();
  g.arc(0, 0, state.radius, 0, 2 * Math.PI);
  g.lineWidth = 0.2;
  g.strokeStyle = COLORS.text;
  g.stroke();

  if (state.probe) {
    const { radius, theta } = state.probe;
    g.beginPath();
    g.arc(radius * Math.cos(theta), radius * Math.sin(theta), 1.7, 0, 2 * Math.PI);
    g.strokeStyle = COLORS.background; // a paper halo keeps the marker clear of the marks
    g.lineWidth = 1;
    g.stroke();
    g.strokeStyle = COLORS.text;
    g.lineWidth = 0.4;
    g.stroke();
  }

  if (playing() && state.reading) {
    const { startFrame, status } = state.reading;
    const frame = Math.floor(position() * FRAMES_PER_SECOND);
    const { x, y } = pointAt((startFrame + frame) * FRAME_LENGTH);
    g.beginPath();
    g.arc(x, y, 1.1, 0, 2 * Math.PI);
    g.fillStyle = COLORS[status[frame]] ?? COLORS.text;
    g.fill();
  }
}

let animating = false;
function animate() {
  if (animating) return;
  animating = true;
  requestAnimationFrame(function tick() {
    drawDisc();
    drawPlayhead();
    animating = playing();
    if (animating) requestAnimationFrame(tick);
  });
}

const waveImage = document.createElement('canvas');

function drawWave() {
  const canvas = $('wave');
  const { g, width, height } = prepare(canvas);
  const { pcm, bad } = state.reading;
  const heard = conceal(pcm, bad, state.mode);
  const samples = pcm.length / 2;
  let peak = 1;
  for (const v of heard) peak = Math.max(peak, Math.abs(v));
  for (let px = 0; px < width; px++) {
    let lo = 0;
    let hi = 0;
    let lost = false;
    const end = Math.floor(((px + 1) * samples) / width);
    for (let i = Math.floor((px * samples) / width); i < end; i++) {
      const v = heard[2 * i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      if (bad[2 * i] || bad[2 * i + 1]) lost = true;
    }
    if (lost) {
      g.fillStyle = 'rgb(201 47 28 / 0.4)';
      g.fillRect(px, 0, 1, height);
    }
    g.fillStyle = COLORS.wave;
    const top = height / 2 - (hi / peak) * (height / 2 - 2);
    const bottom = height / 2 - (lo / peak) * (height / 2 - 2);
    g.fillRect(px, top, 1, Math.max(1, bottom - top));
  }
  waveImage.width = canvas.width;
  waveImage.height = canvas.height;
  waveImage.getContext('2d').drawImage(canvas, 0, 0);
}

function drawPlayhead() {
  if (!waveImage.width || !waveImage.height) return;
  const { g, width, height } = prepare($('wave'));
  g.drawImage(waveImage, 0, 0, width, height);
  if (!playing()) return;
  g.fillStyle = COLORS.text;
  g.fillRect((position() / voice.duration) * width, 0, 1.5, height);
}

function drawScope({ turns, signal, misread, bits }) {
  {
    const { g, width, height } = prepare($('pits'));
    const cell = width / bits;
    const row = height / turns.length;
    const middle = (turns.length - 1) / 2;
    turns.forEach(({ levels, severity }, t) => {
      const y = (t + 0.5) * row;
      g.fillStyle = t === middle ? BENCH.landFocus : BENCH.land;
      g.fillRect(0, t * row, width, row);
      g.fillStyle = BENCH.pit;
      for (let i = 0; i < bits;) {
        let end = i + 1;
        while (end < bits && levels[end] === levels[i]) end++;
        if (levels[i] < 0) {
          g.beginPath();
          g.roundRect(i * cell, y - row * 0.18, (end - i) * cell, row * 0.36, row * 0.18);
          g.fill();
        }
        i = end;
      }
      for (let i = 0; i < bits; i++) {
        if (severity[i] <= 0) continue;
        g.fillStyle = `rgb(${BENCH.damage} / ${0.7 * severity[i]})`;
        g.fillRect(i * cell, t * row, cell, row);
      }
    });
    const bar = (0.01 / BIT_LENGTH) * cell; // 10 micrometres
    g.fillStyle = BENCH.text;
    g.fillRect(12, height - 12, bar, 2);
    g.font = '12px ui-monospace, Menlo, monospace';
    g.fillText('10 µm', 12, height - 18);
  }
  {
    const { g, width, height } = prepare($('signal'));
    const x = (i) => ((i + 0.5) * width) / bits;
    const y = (v) => height / 2 - v * (height / 2 - 8);
    g.strokeStyle = BENCH.grid;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, height / 2);
    g.lineTo(width, height / 2);
    g.stroke();
    g.strokeStyle = BENCH.trace;
    g.lineWidth = 1.5;
    g.lineJoin = 'round';
    g.beginPath();
    signal.forEach((v, i) => g.lineTo(x(i), y(Math.max(-1.1, Math.min(1.1, v)))));
    g.stroke();
  }
  const { radius } = state.probe ?? state;
  $('scope-note').textContent = `Five turns at ${radius.toFixed(1)} mm, ${(TRACK_PITCH * 1000).toFixed(1)} µm apart, `
    + `and the laser signal from the middle one. ${misread} of ${bits} channel bits misread. Point at the disc to move.`;
}

// ---------------------------------------------------------------- scratching

function discPoint(event) {
  const box = disc.getBoundingClientRect();
  const scale = (box.width / 2 - 2) / DISC_RADIUS;
  return [
    (event.clientX - box.left - box.width / 2) / scale,
    (event.clientY - box.top - box.height / 2) / scale,
  ];
}

disc.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  disc.setPointerCapture(event.pointerId);
  state.drawing = {
    type: 'stroke', points: [discPoint(event)], width: Number($('width').value), severity: 1,
  };
  drawDisc();
});

disc.addEventListener('pointermove', (event) => {
  const [x, y] = discPoint(event);
  if (state.drawing) {
    const [px, py] = state.drawing.points.at(-1);
    if (Math.hypot(x - px, y - py) < 0.3) return;
    state.drawing.points.push([x, y]);
    drawDisc();
    return;
  }
  const radius = Math.hypot(x, y);
  if (radius < INNER_RADIUS || radius > OUTER_RADIUS) return;
  state.probe = { radius, theta: Math.atan2(y, x) };
  drawDisc();
  updateScope();
});

function endScratch() {
  if (!state.drawing) return;
  const { points, width } = state.drawing;
  const radii = points.map(([x, y]) => Math.hypot(x, y));
  const nearest = Math.min(...radii) - width / 2;
  const farthest = Math.max(...radii) + width / 2;
  // If the laser would miss the new scratch, move it there so it can be heard.
  if (state.radius < nearest || state.radius > farthest) {
    const middle = radii[radii.length >> 1];
    state.radius = Math.round(10 * Math.min(OUTER_RADIUS, Math.max(INNER_RADIUS, middle))) / 10;
  }
  state.shapes = [...state.shapes, state.drawing];
  state.drawing = null;
  state.preset = null;
  state.probe = null;
  showControls();
  drawDisc();
  damageChanged();
}
disc.addEventListener('pointerup', endScratch);
disc.addEventListener('pointercancel', () => { state.drawing = null; drawDisc(); });

let resizing = 0;
addEventListener('resize', () => {
  cancelAnimationFrame(resizing);
  resizing = requestAnimationFrame(() => {
    paintDisc();
    if (state.reading) drawWave();
    updateScope();
  });
});

// ---------------------------------------------------------------- start

showControls();
paintDisc();
ask('load').then(damageChanged, (error) => { $('busy').textContent = error.message; });
