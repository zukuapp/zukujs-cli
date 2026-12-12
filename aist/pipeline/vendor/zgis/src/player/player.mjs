// Browser player shared by `zgis dev` and `zgis export`. It checks for a
// secure context, opens the signed package with the web host, maps keyboard
// and on-screen buttons to input slots, and runs 60 ticks per second (at most
// 4 catch-up ticks per frame, none while the page is hidden). Runtime 1.1
// packages also get the HUD, persistent state slots and sound bindings.
import { openPlayerSession } from './session.mjs';
import { createInputState, secureContextProblem, touchButtonLayout } from './inputs.mjs';
import { messages, pickLanguage } from './messages.mjs';
import { TICKS_PER_SECOND, carryState, createTickClock, tickTimeMs } from '../state-feedback.mjs';

export { TICKS_PER_SECOND };
const LOG_LIMIT = 200;
const HUD_INTERVAL_MS = 500;

function element(tag, attributes = {}, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) continue;
    if (name === 'text') node.textContent = value;
    else node.setAttribute(name, value === true ? '' : String(value));
  }
  for (const child of children) node.append(child);
  return node;
}

function base64(text) {
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
}

async function fetchBytes(url) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + url);
  return new Uint8Array(await response.arrayBuffer());
}

function editable(target) {
  return target instanceof HTMLElement
    && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
}

export function createPlayer(root, { base = '.', language = pickLanguage(navigator.languages ?? [navigator.language]) } = {}) {
  const text = messages(language);
  const status = element('p', { class: 'zgis-status', role: 'status', 'aria-live': 'polite', text: text.loading });
  // The page can ship the canvas in its HTML; the player adopts it.
  const canvas = root.querySelector('canvas') ?? element('canvas', { class: 'zgis-canvas' });
  canvas.classList.add('zgis-canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', text.title);
  const stageBox = element('div', { class: 'zgis-stage', hidden: true }, [canvas]);
  const logBody = element('tbody');
  const logEmpty = element('p', { class: 'zgis-log-empty', text: text.emitLogEmpty });
  const log = element('section', { class: 'zgis-log', hidden: true, 'aria-label': text.emitLog }, [
    element('h2', { class: 'zgis-heading', text: text.emitLog }),
    logEmpty,
    element('table', { class: 'zgis-log-table' }, [
      element('thead', {}, [element('tr', {}, [text.tick, text.channel, text.value].map((label) => element('th', { scope: 'col', text: label })))]),
      logBody,
    ]),
  ]);
  const retry = element('button', { type: 'button', class: 'zgis-button', hidden: true, text: text.retry });
  const restartButton = element('button', { type: 'button', class: 'zgis-button', hidden: true, text: text.restart });
  // HUD: values outside aria-live (no reading every second), messages in a polite live region.
  const hudValues = element('dl', { class: 'zgis-hud-values' });
  const hudMessage = element('p', { class: 'zgis-hud-message', role: 'status', 'aria-live': 'polite' });
  const hud = element('section', { class: 'zgis-hud', hidden: true, 'aria-label': text.hud }, [hudValues, hudMessage]);
  const touch = element('div', { class: 'zgis-touch', role: 'group', 'aria-label': text.controls, hidden: true });
  const keyHint = element('p', { class: 'zgis-keys', hidden: true });
  root.replaceChildren(status, retry, restartButton, hud, stageBox, log, touch, keyHint);

  const listeners = new Set();
  let config = null;
  let session = null;
  let inputs = createInputState();
  let frame = 0;
  let startedAt = 0;
  const clock = createTickClock();
  let raf = 0;
  let paused = false;
  let generation = 0;
  let hudItems = [];
  let hudShownAt = -Infinity;
  let hudMessages = new Map();

  function setStatus(message, kind = 'info') {
    status.textContent = message;
    status.dataset.kind = kind;
    status.hidden = !message;
  }

  function emitLog(tick, events) {
    if (!session || session.stage) return;
    for (const { channel, value } of events) {
      logBody.prepend(element('tr', {}, [tick, channel, value].map((cell) => element('td', { text: cell }))));
    }
    while (logBody.rows.length > LOG_LIMIT) logBody.deleteRow(-1);
    logEmpty.hidden = logBody.rows.length > 0;
  }

  // HUD text is a string or { ko, en }; pick the page language, then English, then Korean.
  function localText(value) {
    return typeof value === 'string' ? value : value[language] ?? value.en ?? value.ko;
  }

  function renderHud(player) {
    hudItems = (session?.runtime ? player.hud ?? [] : []);
    hud.hidden = hudItems.length === 0;
    hudValues.replaceChildren();
    hudMessages = new Map();
    hudMessage.textContent = '';
    hudShownAt = -Infinity;
    for (const item of hudItems) {
      if (item.label === undefined) continue;
      const value = element('dd', { text: '0' });
      hudValues.append(element('div', { class: 'zgis-hud-item' }, [element('dt', { text: localText(item.label) }), value]));
      item.cell = value;
    }
  }

  function updateHud(values, force = false) {
    if (!hudItems.length || !values) return;
    const now = performance.now();
    if (force || now - hudShownAt >= HUD_INTERVAL_MS) {
      hudShownAt = now;
      for (const item of hudItems) if (item.cell) item.cell.textContent = String(values[item.state] ?? 0);
    }
    // Messages appear when the value turns nonzero, so screen readers hear them once.
    const shown = hudItems.filter((item) => item.message !== undefined && values[item.state] !== 0).map((item) => localText(item.message));
    const key = shown.join('\n');
    if (key !== hudMessages.get('key')) {
      hudMessages.set('key', key);
      hudMessage.textContent = shown.join(' ');
    }
  }

  function renderControls(player) {
    const buttons = player.touchButtons ?? [];
    touch.replaceChildren();
    touch.hidden = buttons.length === 0;
    const layout = touchButtonLayout(buttons.length, root.clientWidth || 320);
    touch.style.setProperty('--zgis-touch-size', layout.size + 'px');
    for (const { name, label } of buttons) {
      const button = element('button', { type: 'button', class: 'zgis-touch-button', 'data-name': name, 'aria-pressed': 'false', text: label });
      const down = (event) => {
        event.preventDefault();
        button.setPointerCapture?.(event.pointerId);
        inputs.touchDown(name);
        button.setAttribute('aria-pressed', 'true');
      };
      const up = () => {
        inputs.touchUp(name);
        button.setAttribute('aria-pressed', 'false');
      };
      button.addEventListener('pointerdown', down);
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, up);
      button.addEventListener('keydown', (event) => {
        if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
          event.preventDefault();
          inputs.touchDown(name);
          button.setAttribute('aria-pressed', 'true');
        }
      });
      button.addEventListener('keyup', (event) => {
        if (event.key === ' ' || event.key === 'Enter') up();
      });
      button.addEventListener('contextmenu', (event) => event.preventDefault());
      touch.append(button);
    }
    const keys = (player.inputs ?? []).filter((source) => source?.startsWith('key:')).map((source) => source.slice(4));
    keyHint.hidden = keys.length === 0;
    keyHint.textContent = keys.length ? text.keys + ': ' + keys.join(', ') : '';
  }

  function tick() {
    // Runtime 1.1 derives time.ms from the tick count, so runs repeat exactly.
    const time = session.runtime ? tickTimeMs(frame) : performance.now() - startedAt;
    const values = inputs.sample(frame, time);
    const composed = session.runtime ? composedInputs(values) : values;
    const current = frame;
    let state;
    try {
      state = session.step(values);
    } catch (error) {
      // A tick error stops the game; it starts again only from the beginning or a reload.
      stop();
      setStatus(text.stopped + ' ' + error.message, 'error');
      restartButton.hidden = false;
      for (const listener of listeners) listener({ type: 'error', frame: current, inputs: values, composed, error });
      return false;
    }
    frame += 1;
    emitLog(current, state.events);
    updateHud(state.state);
    for (const listener of listeners) {
      listener({ type: 'tick', frame: current, inputs: values, composed, result: state.result, events: state.events, state: state.state, sounds: state.sounds ?? [] });
    }
    return true;
  }

  // The full input vector of a runtime 1.1 tick, for the debug panel.
  function composedInputs(values) {
    const composed = [...values];
    for (const slot of session.runtime.slots) {
      while (composed.length <= slot.input) composed.push(0);
      composed[slot.input] = session.runtime.values()[slot.name];
    }
    return composed;
  }

  function loop(now) {
    raf = requestAnimationFrame(loop);
    const ticks = clock.advance(now, { hidden: paused || !session || document.hidden });
    for (let count = 0; count < ticks; count += 1) {
      if (!tick()) return;
    }
  }

  function start() {
    clock.reset();
    if (!raf) raf = requestAnimationFrame(loop);
  }

  function stop() {
    cancelAnimationFrame(raf);
    raf = 0;
  }

  async function open(next = config) {
    const current = ++generation;
    config = next;
    const previous = session?.runtime ? { slots: session.runtime.slots, values: session.runtime.values() } : null;
    const problem = secureContextProblem(globalThis);
    if (problem) {
      setStatus(text[problem], 'error');
      return null;
    }
    setStatus(text.loading);
    retry.hidden = true;
    restartButton.hidden = true;
    try {
      const url = (name) => new URL(name, new URL(base + '/', location.href)).href;
      const [bytes, wasm] = await Promise.all([fetchBytes(url(config.package)), fetchBytes(url(config.wasm))]);
      const publicKey = await crypto.subtle.importKey('spki', base64(config.publicKey), 'Ed25519', false, ['verify']);
      const opened = await openPlayerSession({
        canvas,
        bytes,
        wasm,
        trust: { resolveKey: (keyId) => (keyId === config.keyId ? publicKey : null) },
        onDebug: (event) => { for (const listener of listeners) listener({ type: 'debug', ...event }); },
      });
      if (current !== generation) {
        opened.close();
        return null;
      }
      session?.close();
      session = opened;
      // zgis dev reload: keep state slots whose name and initial value did not change.
      const carried = previous && session.runtime ? carryState(previous.slots, previous.values, session.runtime.slots) : null;
      if (carried) session.runtime.assign(carried);
      stageBox.hidden = !session.stage;
      log.hidden = Boolean(session.stage);
      if (session.stage) stageBox.style.setProperty('--zgis-aspect', session.stage.width + ' / ' + session.stage.height);
      const playerConfig = config.player ?? {};
      inputs.configure(playerConfig);
      renderControls(playerConfig);
      renderHud(playerConfig);
      if (session.runtime) updateHud(session.runtime.values(), true);
      if (!carried) frame = 0;
      startedAt = performance.now();
      setStatus('');
      start();
      for (const listener of listeners) listener({ type: 'open', manifest: session.manifest, stage: session.stage });
      return session;
    } catch (error) {
      if (current !== generation) return null;
      const message = /WebGL 2/.test(error.message) ? text.webgl : text.failed + ' ' + error.message;
      setStatus(message, 'error');
      retry.hidden = false;
      for (const listener of listeners) listener({ type: 'error', error });
      return null;
    }
  }

  // Starts the game from the beginning: state slots back to their initial
  // values (persistent ones kept unless keepPersistent is false), tick 0.
  async function restart({ keepPersistent = true } = {}) {
    if (!session) return;
    if (!session.runtime) {
      await open();
      return;
    }
    await session.runtime.reset({ keepPersistent });
    frame = 0;
    startedAt = performance.now();
    restartButton.hidden = true;
    setStatus('');
    updateHud(session.runtime.values(), true);
    for (const listener of listeners) listener({ type: 'reset', keepPersistent, state: session.runtime.values() });
    start();
  }

  retry.addEventListener('click', () => open());
  restartButton.addEventListener('click', () => restart());
  window.addEventListener('keydown', (event) => {
    if (editable(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
    if (inputs.handlesKey(event.code)) {
      event.preventDefault();
      inputs.keyDown(event.code);
    }
  });
  window.addEventListener('keyup', (event) => inputs.keyUp(event.code));
  window.addEventListener('blur', () => inputs.releaseAll());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      inputs.releaseAll();
      session?.runtime?.flush();
    }
  });
  window.addEventListener('pagehide', () => session?.runtime?.flush());

  return {
    open,
    get session() { return session; },
    get inputs() { return inputs; },
    get frame() { return frame; },
    restart,
    get paused() { return paused; },
    pause() { paused = true; },
    resume() { paused = false; },
    // Runs exactly one tick while paused.
    stepOnce() {
      if (session && paused) tick();
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      stop();
      session?.close();
      session = null;
    },
  };
}
