// Drives the real app.js and worker.js against a small fake DOM. This catches
// crashes and broken wiring. It says nothing about how the page looks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);

class FakeElement {
  constructor(id = '') {
    Object.assign(this, {
      id, children: [], attributes: {}, listeners: {}, textContent: '', value: '',
      clientWidth: 600, clientHeight: 600, width: 0, height: 0, className: '',
      classList: { add() {}, remove() {} },
    });
  }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  replaceChildren(...children) { this.children = children; }
  setPointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 600, height: 600 }; }
  getContext() {
    this.context ??= new Proxy({}, {
      get: (target, key) => {
        if (key in target) return target[key];
        if (key === 'createConicGradient') return () => ({ addColorStop() {} });
        return (...args) => {
          for (const a of args) if (typeof a === 'number') assert.ok(Number.isFinite(a), `${String(key)}(${args})`);
        };
      },
    });
    return this.context;
  }
}

test('app: loads, plays presets, accepts a drawn scratch and reports results', async () => {
  const elements = Object.fromEntries(ids.map((id) => [id, new FakeElement(id)]));
  elements.width.value = '0.5';
  const self = {};
  const pageWorker = { postMessage: (data) => setTimeout(() => self.onmessage({ data })) };
  self.postMessage = (data) => setTimeout(() => pageWorker.onmessage({ data }));
  Object.assign(globalThis, {
    self,
    Worker: class { constructor() { return pageWorker; } },
    document: {
      getElementById: (id) => elements[id] ?? assert.fail(`index.html has no #${id}`),
      createElement: () => new FakeElement(),
      body: new FakeElement(),
    },
    devicePixelRatio: 2,
    addEventListener() {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
  });
  await import('../worker.js');
  await import('../app.js');

  const settle = async (pattern) => {
    for (let i = 0; i < 400; i++) {
      await sleep(25);
      if (pattern.test(elements.verdict.textContent)) return;
    }
    assert.fail(`verdict stuck at "${elements.verdict.textContent}" (${elements.busy.textContent})`);
  };
  const press = (container, label) => {
    const button = elements[container].children.find((b) => b.textContent === label);
    assert.ok(button, `button ${label}`);
    button.listeners.click();
  };

  await settle(/every sample recovered/);
  assert.equal(elements.play.disabled, false);
  // The microscope must show the damage straight away, without any hovering.
  const showsDamage = async (radius) => {
    const pattern = new RegExp(`at ${radius} mm.* [1-9]\\d* of 200 channel bits misread`);
    for (let i = 0; i < 80 && !pattern.test(elements['scope-note'].textContent); i++) await sleep(25);
    assert.match(elements['scope-note'].textContent, pattern);
  };
  await showsDamage('36.0');
  press('listen', 'Tangential');
  await settle(/% of samples lost/);
  await showsDamage('52.0');
  press('presets', 'Drilled holes');
  await settle(/every sample recovered/);
  await showsDamage('36.0');
  press('conceal', 'Mute uncorrectable');
  elements.clear.listeners.click();
  await settle(/Nothing to repair/);

  // Drag 20 mm along the track at the bottom of the disc, away from the laser.
  const mm = 298 / 60;
  const event = (x, y) => ({ button: 0, pointerId: 1, clientX: 300 + x * mm, clientY: 300 + y * mm });
  const { pointerdown, pointermove, pointerup } = elements.disc.listeners;
  pointerdown(event(-10, 50));
  for (let x = -9; x <= 10; x++) pointermove(event(x, Math.sqrt(2600 - x * x)));
  pointerup(event(10, 50));
  assert.ok(Math.abs(Number(elements.radius.value) - 51) < 0.3, 'laser moved to the scratch');
  await settle(/% of samples lost/);

  pointermove(event(0, 51));
  await sleep(300);
  assert.match(elements['scope-note'].textContent, /channel bits misread/);
  assert.equal(elements.busy.textContent, '');
});
