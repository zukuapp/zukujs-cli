// Runtime contract 1.1 session: the feedback loop around one opened game.
// Used by openWebPlaySession, the `zgis dev`/`zgis export` player and the
// Node runners. It imports no compiler code, so exported players stay small.
//
//   game   { stepState(players, compose), draw?(frame) }   (web-host with stateFeedback)
//   store  { read(slot), commit(slot, expectedRevision, bytes) }   (openWebSaves) or undefined
//   audio  { play(assetId, bus, gain) }   or undefined
//   stage  stage.json object (re-read on reset so rectangles start where they began)
import {
  createStateFeedback, decodeSave, encodeSave, mergeSave, readRuntimeContract, saveSlot, soundTriggers,
} from './state-feedback.mjs';
import { readWebStage } from './stage-2d.mjs';

const WRITE_INTERVAL_MS = 1000;
const MAX_ATTEMPTS = 3;

export class SessionHaltedError extends Error {
  constructor(cause) {
    super('The game stopped after a tick error. Call state.reset() or open the game again.', { cause });
    Object.assign(this, { name: 'SessionHaltedError', code: 'SessionHalted' });
  }
}

const isConflict = (error) => error?.code === 'Conflict';

async function readStored(store, slot, state) {
  const record = await store.read(slot);
  if (!record) return { revision: 0, values: {} };
  return { revision: record.revision ?? 0, values: decodeSave(record.bytes, state) };
}

export async function createStateSession({
  game, contract, gameId, saveSchemaVersion = 1, stage = null, store, audio,
  now = () => Date.now(), onDebug = () => {},
}) {
  const state = contract.state;
  const sounds = contract.sounds ?? [];
  const slot = saveSlot(saveSchemaVersion);
  const persistent = Boolean(state?.slots.some((entry) => entry.persist));
  const saving = persistent && store ? store : null;
  let persisted = {};
  if (saving) {
    try {
      persisted = (await readStored(saving, slot, state)).values;
    } catch (error) {
      onDebug({ type: 'save-error', error });
    }
  }
  const machine = state ? createStateFeedback(state, { persisted }) : null;
  let stageView = stage ? readWebStage(stage) : null;
  let halted = null;
  let tick = 0;
  let dirty = false;
  let lastWrite = -Infinity;
  // `writing` never rejects, so a failed write does not skip the next one.
  let writing = Promise.resolve();
  let timer = null;
  let closed = false;
  // reset() starts a new epoch: writes queued before it are dropped and a
  // merge that finishes after it does not bring old values back.
  let epoch = 0;
  // Persist values the store holds after our last successful write (or the open).
  let saved = machine ? JSON.stringify(machine.persistValues()) : '{}';

  // Writes persist values; on a conflict merges with what another tab stored.
  async function write({ overwrite = false, from = epoch } = {}) {
    if (!saving || from !== epoch) return;
    const ours = machine.persistValues();
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const stored = await readStored(saving, slot, state);
      if (from !== epoch) return;
      const values = overwrite ? ours : mergeSave(ours, stored.values, state);
      try {
        await saving.commit(slot, stored.revision, encodeSave(values));
        saved = JSON.stringify(values);
        // Adopt merged values unless a newer tick or a reset changed them meanwhile.
        if (!overwrite && from === epoch && JSON.stringify(machine.persistValues()) === JSON.stringify(ours)) machine.assign(values);
        return;
      } catch (error) {
        if (!isConflict(error) || attempt === MAX_ATTEMPTS) throw error;
      }
    }
  }

  function queueWrite(options) {
    dirty = false;
    lastWrite = now();
    const from = epoch;
    writing = writing.then(() => write({ ...options, from })).catch((error) => onDebug({ type: 'save-error', error }));
    return writing;
  }

  function scheduleWrite() {
    if (!saving || halted || closed) return;
    dirty = true;
    const wait = lastWrite + WRITE_INTERVAL_MS - now();
    if (wait <= 0) {
      queueWrite();
      return;
    }
    if (timer === null && typeof setTimeout === 'function') {
      timer = setTimeout(() => {
        timer = null;
        if (dirty && !halted && !closed) queueWrite();
      }, wait);
    }
  }

  function clearTimer() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  return {
    contract,
    get halted() { return halted !== null; },
    get haltError() { return halted; },
    get tick() { return tick; },
    step(players = []) {
      if (closed) throw new Error('Web game is closed');
      if (halted) throw new SessionHaltedError(halted);
      const compose = machine ? (values) => machine.compose(values) : (values) => values;
      let result;
      try {
        result = game.stepState(players, compose);
      } catch (error) {
        halted = error;
        clearTimer();
        throw error;
      }
      tick += 1;
      const committed = machine?.commit(result.events);
      const fired = soundTriggers(sounds, result.events);
      if (audio) {
        for (const binding of fired) {
          Promise.resolve().then(() => audio.play(binding.assetId, binding.bus, binding.gain))
            .catch((error) => onDebug({ type: 'sound-error', asset: binding.asset, error }));
        }
      }
      if (committed?.persist) scheduleWrite();
      const presented = stageView && game.draw ? game.draw(stageView.frame(result.events)) : undefined;
      return {
        ...result,
        ...(presented === undefined ? {} : { presented }),
        ...(machine ? { state: machine.values() } : {}),
        sounds: fired.map((binding) => binding.asset),
      };
    },
    values() { return machine ? machine.values() : {}; },
    // Sets values by name (dev reload, test start state).
    assign(values) { machine?.assign(values); },
    async reset({ keepPersistent = true } = {}) {
      if (closed) throw new Error('Web game is closed');
      clearTimer();
      epoch += 1;
      await writing;
      // Ticks may run while reset() waits; their queued writes belong to the old epoch too.
      epoch += 1;
      clearTimer();
      machine?.reset({ keepPersistent });
      halted = null;
      tick = 0;
      if (stage) {
        stageView = readWebStage(stage);
        if (game.draw) game.draw(stageView.frame([]));
      }
      if (!saving) return;
      if (keepPersistent) {
        // A dropped write may have held kept values the store does not have yet.
        if (JSON.stringify(machine.persistValues()) !== saved) queueWrite();
        return;
      }
      dirty = false;
      lastWrite = now();
      const from = epoch;
      // Overwrite without merge, so the next session starts from initial.
      const pending = writing.then(() => write({ overwrite: true, from }));
      writing = pending.catch(() => {});
      await pending;
    },
    // Sends pending persist values now (best effort).
    flush() {
      clearTimer();
      if (dirty && !halted) return queueWrite();
      return writing;
    },
    async close() {
      if (closed) return;
      clearTimer();
      if (dirty && !halted) queueWrite();
      closed = true;
      await writing;
    },
  };
}

// Opens the runtime 1.1 session for a game opened with stateFeedback, or
// returns null for 1.0 packages. Persist slots use the game's save store
// (opened by the host with the session partition), sounds use its audio.
export async function attachStateSession(game, { stage = null, onDebug } = {}) {
  const contract = readRuntimeContract(game.manifest);
  if (contract.hostAbi !== '1.1') return null;
  return createStateSession({
    game, contract, stage, onDebug,
    gameId: game.manifest.gameId,
    saveSchemaVersion: game.manifest.saveSchemaVersion,
    store: contract.state?.slots.some((slot) => slot.persist) ? game.save : undefined,
    audio: contract.sounds.length ? game.audio : undefined,
  });
}

// AudioContext factory for openWebGame: only packages with sound bindings get one.
export function soundContextFactory(scope = globalThis) {
  return (manifest, contract) => {
    const Context = scope.AudioContext ?? scope.webkitAudioContext;
    if (!contract?.sounds?.length || typeof Context !== 'function') return undefined;
    return new Context();
  };
}

// Browsers start audio only after a user gesture: resume on the first key,
// pointer or touch input. Returns a function that removes the listeners.
export function resumeOnGesture(context, target = globalThis) {
  if (!context || typeof target?.addEventListener !== 'function') return () => {};
  const types = ['keydown', 'pointerdown', 'touchstart'];
  const resume = () => {
    if (context.state !== 'suspended') remove();
    else Promise.resolve(context.resume?.()).then(remove, () => {});
  };
  function remove() {
    for (const type of types) target.removeEventListener(type, resume, true);
  }
  for (const type of types) target.addEventListener(type, resume, true);
  return remove;
}
