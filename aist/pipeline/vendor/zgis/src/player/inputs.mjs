// Builds the input slot values for each tick from player.inputs in
// zgis.config.json. Sources: key:<KeyboardEvent.code>, touch:<button name>,
// frame, time.ms, or null (always 0).
export const COUNTER_LIMIT = 2_147_483_648;

export function wrapCounter(value) {
  const whole = Math.floor(Number(value) || 0);
  return ((whole % COUNTER_LIMIT) + COUNTER_LIMIT) % COUNTER_LIMIT;
}

export function createInputState(player = {}) {
  let sources = [];
  let keyCodes = new Set();
  const keys = new Set();
  const touches = new Set();
  const overrides = new Map();
  const state = {
    get sources() { return [...sources]; },
    // Replaces the slot sources and keeps held keys, buttons and pins, so a
    // rebuild in `zgis dev` does not drop the current input.
    configure(next = {}) {
      sources = [...(next.inputs ?? [])];
      keyCodes = new Set(sources.filter((source) => source?.startsWith('key:')).map((source) => source.slice(4)));
      for (const slot of overrides.keys()) if (slot >= sources.length) overrides.delete(slot);
    },
    // True when the key is mapped to a slot, so the player can keep the
    // browser from scrolling on arrow keys or the space bar.
    handlesKey(code) { return keyCodes.has(code); },
    keyDown(code) { keys.add(code); },
    keyUp(code) { keys.delete(code); },
    touchDown(name) { touches.add(name); },
    touchUp(name) { touches.delete(name); },
    releaseAll() { keys.clear(); touches.clear(); },
    // Debug panel: pin a slot to a value (null removes the pin).
    override(slot, value) {
      if (value === null) overrides.delete(slot);
      else overrides.set(slot, value | 0);
    },
    overrides() { return new Map(overrides); },
    sample(frame, timeMs) {
      return sources.map((source, slot) => {
        if (overrides.has(slot)) return overrides.get(slot);
        if (source === null) return 0;
        if (source === 'frame') return wrapCounter(frame);
        if (source === 'time.ms') return wrapCounter(timeMs);
        if (source.startsWith('key:')) return keys.has(source.slice(4)) ? 1 : 0;
        if (source.startsWith('touch:')) return touches.has(source.slice(6)) ? 1 : 0;
        return 0;
      });
    },
  };
  state.configure(player);
  return state;
}

// Touch buttons are laid out in one row that wraps. Each button keeps a
// 44 x 44 CSS pixel minimum target and grows to share the available width.
export const MIN_TOUCH_TARGET = 44;
export const TOUCH_GAP = 8;

export function touchButtonLayout(count, availableWidth) {
  if (!count) return { columns: 0, rows: 0, size: 0 };
  const width = Math.max(MIN_TOUCH_TARGET, Math.floor(availableWidth));
  const fit = Math.max(1, Math.floor((width + TOUCH_GAP) / (MIN_TOUCH_TARGET + TOUCH_GAP)));
  const columns = Math.min(count, fit);
  const rows = Math.ceil(count / columns);
  const size = Math.max(MIN_TOUCH_TARGET, Math.min(72, Math.floor((width - TOUCH_GAP * (columns - 1)) / columns)));
  return { columns, rows, size };
}

// WebCrypto Ed25519 signature checks need a secure context (HTTPS or localhost).
export function secureContextProblem(scope = globalThis) {
  if (!scope.isSecureContext || !scope.crypto?.subtle) return 'insecure';
  if (typeof scope.WebAssembly?.instantiate !== 'function') return 'wasm';
  return null;
}
