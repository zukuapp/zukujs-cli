// Page entry for `zgis dev`: the player plus a build error overlay, live
// reload over /__zgis/events and a debug panel (input slots, pause, one tick,
// emit log, fuel per tick, exception code, and for runtime 1.1 the state
// slots, reset buttons, sound log and the inputs of a stopped tick).
// Shortcuts: Shift+P pause or resume, Shift+N run one tick.
import { createPlayer } from './player.mjs';
import { messages, pickLanguage } from './messages.mjs';
import { FUEL_PER_TICK, VmError, openVm } from '../runtime.mjs';
import { formatDiagnostic } from './diagnostic.mjs';

const language = pickLanguage(navigator.languages ?? [navigator.language]);
document.documentElement.lang = language;
const text = messages(language);
const root = document.getElementById('zgis-player');
const app = root.parentElement;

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

// Build error overlay: same file, line, column and message as the terminal.
const overlayMessage = element('pre', { class: 'zgis-overlay-message' });
const overlayClose = element('button', { type: 'button', class: 'zgis-button', text: text.close });
const overlay = element('section', { class: 'zgis-overlay', role: 'alert', hidden: true }, [
  element('h2', { class: 'zgis-heading', text: text.buildError }),
  overlayMessage,
  element('p', { class: 'zgis-overlay-note', text: text.keepRunning }),
  overlayClose,
]);
overlayClose.addEventListener('click', () => { overlay.hidden = true; });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !overlay.hidden) overlay.hidden = true;
});
function showError(diagnostic) {
  if (!diagnostic) {
    overlay.hidden = true;
    return;
  }
  overlayMessage.textContent = formatDiagnostic(diagnostic);
  overlay.hidden = false;
}

// Debug panel.
const pauseButton = element('button', { type: 'button', class: 'zgis-button', 'aria-keyshortcuts': 'Shift+P', text: text.pause });
const stepButton = element('button', { type: 'button', class: 'zgis-button', 'aria-keyshortcuts': 'Shift+N', text: text.step, disabled: true });
const frameValue = element('dd', { text: '0' });
const resultValue = element('dd', { text: '-' });
const fuelValue = element('dd', { text: '-' });
const exceptionValue = element('dd', { text: '-' });
const slotBody = element('tbody');
const emitList = element('ul', { class: 'zgis-emits' });
const stateBody = element('tbody');
const resetStateButton = element('button', { type: 'button', class: 'zgis-button', text: text.resetState });
const resetSavedButton = element('button', { type: 'button', class: 'zgis-button', text: text.resetSaved });
const soundList = element('ul', { class: 'zgis-emits' });
const soundEmpty = element('p', { class: 'zgis-log-empty', text: text.soundLogEmpty });
const failedInputs = element('p', { class: 'zgis-emits', hidden: true });
const stateSection = element('section', { hidden: true, 'aria-label': text.stateSlots }, [
  element('h3', { class: 'zgis-subheading', text: text.stateSlots }),
  element('div', { class: 'zgis-debug-actions' }, [resetStateButton, resetSavedButton]),
  element('div', { class: 'zgis-table-scroll' }, [element('table', { class: 'zgis-log-table' }, [
    element('thead', {}, [element('tr', {}, [text.stateName, text.stateInput, text.channel, text.persist, text.value].map((label) => element('th', { scope: 'col', text: label })))]),
    stateBody,
  ])]),
  element('h3', { class: 'zgis-subheading', text: text.soundLog }),
  soundEmpty,
  soundList,
]);
const panel = element('aside', { class: 'zgis-debug', 'aria-label': text.debug }, [
  element('h2', { class: 'zgis-heading', text: text.debug }),
  element('div', { class: 'zgis-debug-actions' }, [pauseButton, stepButton]),
  element('dl', { class: 'zgis-debug-values' }, [
    element('dt', { text: text.frame }), frameValue,
    element('dt', { text: text.result }), resultValue,
    element('dt', { text: text.fuel }), fuelValue,
    element('dt', { text: text.exception }), exceptionValue,
  ]),
  element('h3', { class: 'zgis-subheading', text: text.slots }),
  element('div', { class: 'zgis-table-scroll' }, [element('table', { class: 'zgis-log-table' }, [
    element('thead', {}, [element('tr', {}, [text.slot, text.source, text.value, text.pin].map((label) => element('th', { scope: 'col', text: label })))]),
    slotBody,
  ])]),
  element('h3', { class: 'zgis-subheading', text: text.lastEmits }),
  emitList,
  element('h3', { class: 'zgis-subheading', text: text.failedInputs, hidden: true, id: 'zgis-failed-heading' }),
  failedInputs,
  stateSection,
]);
app.append(overlay, panel);

const player = createPlayer(root, { base: '.', language });
let probe = null;
let probeBytecode = null;
let valueCells = [];
let stateCells = new Map();
const SOUND_LOG_LIMIT = 50;

function renderState() {
  const runtime = player.session?.runtime;
  stateSection.hidden = !runtime?.slots.length;
  stateBody.replaceChildren();
  stateCells = new Map();
  if (!runtime) return;
  const values = runtime.values();
  for (const slot of runtime.slots) {
    const value = element('td', { text: String(values[slot.name] ?? slot.initial) });
    stateCells.set(slot.name, value);
    stateBody.append(element('tr', {}, [
      element('td', { text: slot.name }), element('td', { text: slot.input }), element('td', { text: slot.channel }),
      element('td', { text: slot.persist ? text.yes : text.no }), value,
    ]));
  }
}

function showState(values) {
  if (!values) return;
  for (const [name, cell] of stateCells) cell.textContent = String(values[name]);
}

function logSounds(frame, sounds) {
  if (!sounds?.length) return;
  for (const name of sounds) soundList.prepend(element('li', { text: frame + ': ' + name }));
  while (soundList.children.length > SOUND_LOG_LIMIT) soundList.lastElementChild.remove();
  soundEmpty.hidden = true;
}

function clearFailure() {
  failedInputs.hidden = true;
  document.getElementById('zgis-failed-heading').hidden = true;
}

resetStateButton.addEventListener('click', () => { clearFailure(); player.restart({ keepPersistent: true }); });
resetSavedButton.addEventListener('click', () => { clearFailure(); player.restart({ keepPersistent: false }); });

function renderSlots() {
  slotBody.replaceChildren();
  valueCells = player.inputs.sources.map((source, slot) => {
    const value = element('td', { text: '0' });
    const pin = element('input', { type: 'number', inputmode: 'numeric', step: '1', class: 'zgis-pin', 'aria-label': text.pin + ' ' + slot });
    const pinned = player.inputs.overrides().get(slot);
    if (pinned !== undefined) pin.value = String(pinned);
    pin.addEventListener('change', () => {
      player.inputs.override(slot, pin.value === '' ? null : Number(pin.value));
    });
    slotBody.append(element('tr', {}, [element('td', { text: slot }), element('td', { text: source ?? '-' }), value, element('td', {}, [pin])]));
    return value;
  });
}

// The VM keeps no state between ticks, so re-running a tick (with the
// composed state slot inputs for runtime 1.1) with a smaller budget finds the
// fuel it used.
function measureFuel(inputs) {
  if (!probe || !probeBytecode) return null;
  let low = 1;
  let high = FUEL_PER_TICK;
  try {
    probe.run(probeBytecode, inputs, high);
  } catch {
    return null;
  }
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    try {
      probe.run(probeBytecode, inputs, middle);
      high = middle;
    } catch (error) {
      if (!(error instanceof VmError)) throw error;
      low = middle + 1;
    }
  }
  return low;
}

player.onEvent(async (event) => {
  if (event.type === 'open') {
    renderSlots();
    renderState();
    clearFailure();
    probeBytecode = player.session.bytecode;
    probe ??= await openVm(new Uint8Array(await (await fetch('/__zgis/zgis_vm.wasm')).arrayBuffer()));
    exceptionValue.textContent = '-';
  } else if (event.type === 'tick') {
    frameValue.textContent = String(event.frame);
    resultValue.textContent = String(event.result);
    event.inputs.forEach((value, slot) => { if (valueCells[slot]) valueCells[slot].textContent = String(value); });
    emitList.replaceChildren(...event.events.map(({ channel, value }) => element('li', { text: channel + ': ' + value })));
    showState(event.state);
    logSounds(event.frame, event.sounds);
    if (player.paused || event.frame % 30 === 0) {
      const used = measureFuel(event.composed ?? event.inputs);
      fuelValue.textContent = used === null ? '-' : used + ' / ' + FUEL_PER_TICK;
    }
  } else if (event.type === 'reset') {
    showState(event.state);
    exceptionValue.textContent = '-';
  } else if (event.type === 'error' && event.error) {
    exceptionValue.textContent = event.error.exceptionCode ?? event.error.code ?? '-';
    if (event.composed) {
      failedInputs.textContent = '[' + event.composed.join(', ') + ']';
      failedInputs.hidden = false;
      document.getElementById('zgis-failed-heading').hidden = false;
    }
  }
});

function togglePause() {
  if (player.paused) player.resume();
  else player.pause();
  pauseButton.textContent = player.paused ? text.resume : text.pause;
  stepButton.disabled = !player.paused;
}
pauseButton.addEventListener('click', togglePause);
stepButton.addEventListener('click', () => player.stepOnce());
document.addEventListener('keydown', (event) => {
  if (!event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target instanceof HTMLInputElement) return;
  if (event.code === 'KeyP') {
    event.preventDefault();
    togglePause();
  } else if (event.code === 'KeyN' && player.paused) {
    event.preventDefault();
    player.stepOnce();
  }
});

async function load() {
  const response = await fetch('/__zgis/player.json', { cache: 'no-store' });
  const body = await response.json();
  if (!response.ok) {
    showError(body.error);
    return;
  }
  showError(body.dev?.error);
  await player.open(body);
}

const events = new EventSource('/__zgis/events');
events.addEventListener('build', () => { load(); });
events.addEventListener('error', (event) => {
  if (event.data) showError(JSON.parse(event.data).diagnostic);
});
events.addEventListener('hello', (event) => {
  const { error } = JSON.parse(event.data);
  if (error) showError(error);
});
await load();
