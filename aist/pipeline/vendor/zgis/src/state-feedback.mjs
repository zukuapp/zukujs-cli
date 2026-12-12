// Runtime contract 1.1: state feedback and declarative bindings. The VM keeps
// no state between ticks; a 1.1 host writes the last committed state values
// into declared input slots before each tick and takes them back from
// declared emit channels after a successful tick. Bytecode and VM semantics
// are the same as in 1.0. This module is the pure state machine shared by the
// web player, the Node runners and `zgis test`; it imports no compiler code.
import { FUEL_PER_TICK } from './runtime.mjs';

/** Host ABI strings a 1.1 host opens; anything else is rejected (exact match). */
export const HOST_ABIS = Object.freeze(['1.0', '1.1']);
/** Fuel for every runtime 1.1 tick, on every host. */
export const TICK_FUEL = FUEL_PER_TICK;
export const TICKS_PER_SECOND = 60;
export const MAX_CATCH_UP_TICKS = 4;
export const MAX_STATE_SLOTS = 32;
export const MAX_SOUND_BINDINGS = 32;
export const MAX_SAVE_BYTES = 2048;
export const STATE_CAPABILITY = 'state.feedback';
export const SOUND_BUSES = Object.freeze(['effects', 'music', 'voice']);
export const MERGE_POLICIES = Object.freeze(['replace', 'max', 'min']);

const TICK_MS = 1000 / TICKS_PER_SECOND;
const COUNTER_LIMIT = 2 ** 31;
const slotName = /^[a-z][a-z0-9_]{0,31}$/;
const assetName = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export class RuntimeContractError extends Error {
  constructor(message, path) {
    super(message);
    Object.assign(this, { name: 'RuntimeContractError', path });
  }
}

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const isI32 = (value) => Number.isInteger(value) && value >= -0x8000_0000 && value <= 0x7fff_ffff;
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

// Validates a state slot list. `fail(message, path)` throws; paths are JSON
// pointers relative to the list (/<n>/<field>). Used by the builder with
// project config paths and by hosts with manifest paths.
export function checkStateSlots(slots, fail) {
  if (!Array.isArray(slots) || slots.length < 1 || slots.length > MAX_STATE_SLOTS) {
    fail('state must list 1-' + MAX_STATE_SLOTS + ' slots', '');
  }
  const names = new Set();
  const channels = new Set();
  const inputs = new Set();
  return slots.map((slot, index) => {
    const path = '/' + index;
    if (!isRecord(slot)) fail('A state slot is a JSON object', path);
    for (const key of Object.keys(slot)) {
      if (!['name', 'channel', 'input', 'initial', 'persist', 'merge'].includes(key)) fail('Unknown state slot field: ' + key, path + '/' + key);
    }
    if (typeof slot.name !== 'string' || !slotName.test(slot.name) || names.has(slot.name)) {
      fail('State slot name must be unique lowercase letters, digits or _ (up to 32)', path + '/name');
    }
    if (!integer(slot.channel, 0, 255) || channels.has(slot.channel)) fail('State slot channel must be a unique integer 0-255', path + '/channel');
    if (!integer(slot.input, 0, 63) || inputs.has(slot.input)) fail('State slot input must be a unique integer 0-63', path + '/input');
    if (!isI32(slot.initial)) fail('State slot initial must be a 32-bit integer', path + '/initial');
    // A missing field takes the default; null is not a default (as in the schema).
    const persist = slot.persist === undefined ? false : slot.persist;
    if (typeof persist !== 'boolean') fail('persist must be true or false', path + '/persist');
    if (slot.merge !== undefined && (!persist || !MERGE_POLICIES.includes(slot.merge))) {
      fail('merge must be replace, max or min and needs persist: true', path + '/merge');
    }
    names.add(slot.name);
    channels.add(slot.channel);
    inputs.add(slot.input);
    return {
      name: slot.name, channel: slot.channel, input: slot.input, initial: slot.initial,
      ...(persist ? { persist: true, merge: slot.merge ?? 'replace' } : {}),
    };
  });
}

// Validates a sound binding list (without asset lookup).
export function checkSoundBindings(bindings, fail) {
  if (!Array.isArray(bindings) || bindings.length < 1 || bindings.length > MAX_SOUND_BINDINGS) {
    fail('sounds must list 1-' + MAX_SOUND_BINDINGS + ' bindings', '');
  }
  const channels = new Set();
  return bindings.map((binding, index) => {
    const path = '/' + index;
    if (!isRecord(binding)) fail('A sound binding is a JSON object', path);
    for (const key of Object.keys(binding)) {
      if (!['channel', 'asset', 'bus', 'gain'].includes(key)) fail('Unknown sound binding field: ' + key, path + '/' + key);
    }
    if (!integer(binding.channel, 0, 255) || channels.has(binding.channel)) fail('Sound binding channel must be a unique integer 0-255', path + '/channel');
    if (typeof binding.asset !== 'string' || !assetName.test(binding.asset)) {
      fail('Sound asset name must be letters, digits, _ or - (up to 64)', path + '/asset');
    }
    const bus = binding.bus === undefined ? 'effects' : binding.bus;
    if (!SOUND_BUSES.includes(bus)) fail('bus must be effects, music or voice', path + '/bus');
    const gain = binding.gain === undefined ? 1 : binding.gain;
    if (typeof gain !== 'number' || !Number.isFinite(gain) || gain < 0 || gain > 1) fail('gain must be a number 0-1', path + '/gain');
    channels.add(binding.channel);
    return { channel: binding.channel, asset: binding.asset, bus, gain };
  });
}

// Reads the runtime contract of a signed manifest. 1.0 packages get no state
// and no sounds even when they carry 1.1 extensions. Throws on an unknown
// hostAbi and on invalid 1.1 declarations.
export function readRuntimeContract(manifest) {
  const hostAbi = manifest?.hostAbi;
  if (!HOST_ABIS.includes(hostAbi)) throw new Error('Unsupported ZGIS VM ABI');
  if (hostAbi === '1.0') return { hostAbi, state: null, sounds: [] };
  const extensions = manifest.extensions ?? {};
  const required = manifest.capabilities?.required ?? [];
  const optional = manifest.capabilities?.optional ?? [];
  const failAt = (base) => (message, path) => { throw new RuntimeContractError('Invalid zgis.' + base + ': ' + message, '/extensions/zgis.' + base + path); };
  let state = null;
  const declared = extensions['zgis.state'];
  if (declared !== undefined) {
    const fail = failAt('state');
    if (!isRecord(declared) || declared.version !== 1) fail('version must be 1', '/version');
    for (const key of Object.keys(declared)) if (key !== 'version' && key !== 'slots') fail('Unknown zgis.state field: ' + key, '/' + key);
    const slots = checkStateSlots(declared.slots, (message, path) => fail(message, '/slots' + path));
    if (!required.includes(STATE_CAPABILITY)) fail('state slots need the required capability state.feedback', '');
    if (slots.some((slot) => slot.persist) && !required.includes('save.local') && !optional.includes('save.local')) {
      fail('persistent state slots need save.local', '');
    }
    state = { version: 1, slots };
  } else if (required.includes(STATE_CAPABILITY)) {
    throw new RuntimeContractError('state.feedback is required but the package declares no zgis.state', '/capabilities/required');
  }
  let sounds = [];
  const bound = extensions['zgis.sounds'];
  if (bound !== undefined) {
    const fail = failAt('sounds');
    if (!isRecord(bound) || bound.version !== 1) fail('version must be 1', '/version');
    for (const key of Object.keys(bound)) if (key !== 'version' && key !== 'bindings') fail('Unknown zgis.sounds field: ' + key, '/' + key);
    const audio = extensions['zgis.audio'];
    sounds = checkSoundBindings(bound.bindings, (message, path) => fail(message, '/bindings' + path)).map((binding, index) => {
      if (!isRecord(audio) || !Object.hasOwn(audio, binding.asset) || !integer(audio[binding.asset], 1, 0xffff_ffff)) {
        fail('sound asset is not in zgis.audio: ' + binding.asset, '/bindings/' + index + '/asset');
      }
      return { channel: binding.channel, asset: binding.asset, assetId: audio[binding.asset], bus: binding.bus, gain: binding.gain };
    });
    if (!required.includes('audio.play') && !optional.includes('audio.play')) fail('sound bindings need audio.play', '');
  }
  return { hostAbi, state, sounds };
}

const initialValues = (slots) => Object.fromEntries(slots.map((slot) => [slot.name, slot.initial]));

// The per-session state machine. `persisted` holds restored values for
// persist slots (from decodeSave).
export function createStateFeedback(state, { persisted = {} } = {}) {
  const slots = state.slots;
  const byChannel = new Map(slots.map((slot) => [slot.channel, slot]));
  const length = Math.max(...slots.map((slot) => slot.input)) + 1;
  let values = initialValues(slots);
  for (const slot of slots) if (slot.persist && isI32(persisted[slot.name])) values[slot.name] = persisted[slot.name];
  return {
    slots,
    // Player values first, then state slots overwrite their input slots.
    compose(players = []) {
      const inputs = Array.from({ length: Math.max(players.length, length) }, (_, index) => players[index] ?? 0);
      for (const slot of slots) inputs[slot.input] = values[slot.name];
      return inputs;
    },
    // Applies one successful tick: last write wins, slots not emitted hold.
    commit(events) {
      const next = { ...values };
      for (const { channel, value } of events) {
        const slot = byChannel.get(channel);
        if (slot) next[slot.name] = value;
      }
      const changed = slots.filter((slot) => next[slot.name] !== values[slot.name]);
      values = next;
      return { changed: changed.map((slot) => slot.name), persist: changed.some((slot) => slot.persist) };
    },
    values() { return { ...values }; },
    // Sets named values (test start state, dev reload). Unknown names and non-i32 values are ignored.
    assign(next = {}) {
      for (const slot of slots) if (isI32(next[slot.name])) values[slot.name] = next[slot.name];
    },
    reset({ keepPersistent = true } = {}) {
      const kept = values;
      values = initialValues(slots);
      if (keepPersistent) for (const slot of slots) if (slot.persist) values[slot.name] = kept[slot.name];
    },
    persistValues() {
      return Object.fromEntries(slots.filter((slot) => slot.persist).map((slot) => [slot.name, values[slot.name]]));
    },
  };
}

// Sound bindings that fire for one committed tick: a nonzero emit on the
// channel, at most once per binding, in binding order.
export function soundTriggers(sounds, events) {
  const active = new Set(events.filter((event) => event.value !== 0).map((event) => event.channel));
  return sounds.filter((binding) => active.has(binding.channel)).map((binding) => ({ ...binding }));
}

export function saveSlot(saveSchemaVersion) {
  return 'zgis.state.' + saveSchemaVersion;
}

export function encodeSave(values) {
  const bytes = encoder.encode(JSON.stringify({ v: 1, values }));
  if (bytes.byteLength > MAX_SAVE_BYTES) throw new RangeError('State save exceeds ' + MAX_SAVE_BYTES + ' bytes');
  return bytes;
}

// Restores persist slot values; anything malformed is ignored.
export function decodeSave(bytes, state) {
  let document;
  try {
    document = JSON.parse(decoder.decode(bytes));
  } catch {
    return {};
  }
  if (!isRecord(document) || document.v !== 1 || !isRecord(document.values)) return {};
  const restored = {};
  for (const slot of state.slots) {
    if (slot.persist && Object.hasOwn(document.values, slot.name) && isI32(document.values[slot.name])) {
      restored[slot.name] = document.values[slot.name];
    }
  }
  return restored;
}

// Merges our values with values another tab stored first, per slot policy.
export function mergeSave(ours, stored, state) {
  const merged = {};
  for (const slot of state.slots) {
    if (!Object.hasOwn(ours, slot.name)) continue;
    const theirs = stored[slot.name];
    const mine = ours[slot.name];
    if (!isI32(theirs)) merged[slot.name] = mine;
    else if (slot.merge === 'max') merged[slot.name] = Math.max(mine, theirs);
    else if (slot.merge === 'min') merged[slot.name] = Math.min(mine, theirs);
    else merged[slot.name] = mine;
  }
  return merged;
}

// `zgis dev` reload: keep values of slots whose name and initial value did not change.
export function carryState(beforeSlots, beforeValues, afterSlots) {
  const before = new Map(beforeSlots.map((slot) => [slot.name, slot]));
  const kept = {};
  for (const slot of afterSlots) {
    const old = before.get(slot.name);
    if (old && old.initial === slot.initial && isI32(beforeValues[slot.name])) kept[slot.name] = beforeValues[slot.name];
  }
  return kept;
}

// time.ms for runtime 1.1, derived from the tick count.
export function tickTimeMs(tick) {
  const whole = Math.floor((Number(tick) || 0) * 1000 / TICKS_PER_SECOND);
  return ((whole % COUNTER_LIMIT) + COUNTER_LIMIT) % COUNTER_LIMIT;
}

// Fixed 60 ticks per second. advance(now) returns how many ticks to run for
// this frame: at most MAX_CATCH_UP_TICKS, none while hidden.
export function createTickClock() {
  let last = null;
  let carry = 0;
  return {
    advance(now, { hidden = false } = {}) {
      if (hidden || last === null) {
        last = now;
        carry = 0;
        return 0;
      }
      carry = Math.min(carry + Math.max(0, now - last), TICK_MS * MAX_CATCH_UP_TICKS);
      last = now;
      let ticks = 0;
      // A small tolerance keeps exact 1/60 s frames from losing a tick to rounding.
      while (carry + 1e-6 >= TICK_MS && ticks < MAX_CATCH_UP_TICKS) {
        carry = Math.max(0, carry - TICK_MS);
        ticks += 1;
      }
      return ticks;
    },
    reset() {
      last = null;
      carry = 0;
    },
  };
}
