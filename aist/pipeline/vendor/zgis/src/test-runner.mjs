// Tick tests for `zgis test`. A test file lists ticks; each tick gives the
// input slot values and the expected emits and/or return value. VM variables
// start fresh on every tick. In projects with state slots (runtime contract
// 1.1) the state slot values carry over to the next tick, exactly as in the
// player; projects without them compare every tick on its own.
import { FUEL_PER_TICK, VmError } from './runtime.mjs';
import { createStateFeedback, isI32, soundTriggers } from './state-feedback.mjs';

const MAX_TICKS = 10_000;
const TEST_KEYS = new Set(['$schema', 'name', 'state', 'ticks']);
const TICK_KEYS = new Set(['inputs', 'repeat', 'expect']);
const EXPECT_KEYS = new Set(['emits', 'return', 'state', 'sounds']);

export class TestFormatError extends Error {
  constructor(message, { file, path } = {}) {
    super(message);
    this.name = 'TestFormatError';
    Object.assign(this, { file, path });
  }
}

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Validates parsed test JSON and returns a normalized copy. `contract` is the
// runtime contract of the built package (readRuntimeContract); state and
// sound fields need state slots or sound bindings there.
export function readTestFile(input, file = 'test.json', { contract } = {}) {
  const fail = (message, path) => { throw new TestFormatError(message, { file, path }); };
  const stateNames = new Set(contract?.state?.slots.map((slot) => slot.name) ?? []);
  const soundNames = new Set(contract?.sounds?.map((binding) => binding.asset) ?? []);
  const needState = (path) => { if (!stateNames.size) fail('This project declares no state slots', path); };
  const stateValues = (value, path) => {
    needState(path);
    if (!isRecord(value)) fail('state maps state slot names to i32 values', path);
    for (const [name, slotValue] of Object.entries(value)) {
      if (!stateNames.has(name)) fail('Unknown state slot: ' + name, path + '/' + name);
      if (!isI32(slotValue)) fail('State values are i32 values', path + '/' + name);
    }
    return { ...value };
  };
  if (!isRecord(input)) fail('A test file is a JSON object', '');
  for (const key of Object.keys(input)) if (!TEST_KEYS.has(key)) fail('Unknown test field: ' + key, '/' + key);
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 200) fail('name must be 1-200 characters', '/name');
  if (!Array.isArray(input.ticks) || input.ticks.length < 1 || input.ticks.length > MAX_TICKS) {
    fail('ticks must list 1-' + MAX_TICKS + ' ticks', '/ticks');
  }
  const start = input.state === undefined ? undefined : stateValues(input.state, '/state');
  let total = 0;
  const ticks = input.ticks.map((tick, index) => {
    const path = '/ticks/' + index;
    if (!isRecord(tick)) fail('A tick is a JSON object', path);
    for (const key of Object.keys(tick)) if (!TICK_KEYS.has(key)) fail('Unknown tick field: ' + key, path + '/' + key);
    const inputs = tick.inputs ?? [];
    if (!Array.isArray(inputs) || inputs.length > 64 || !inputs.every(isI32)) {
      fail('inputs must list at most 64 i32 values', path + '/inputs');
    }
    const repeat = tick.repeat ?? 1;
    if (tick.repeat !== undefined) needState(path + '/repeat');
    if (!Number.isInteger(repeat) || repeat < 1 || repeat > MAX_TICKS) fail('repeat must be 1-' + MAX_TICKS, path + '/repeat');
    total += repeat;
    if (total > MAX_TICKS) fail('A test runs at most ' + MAX_TICKS + ' ticks in all', '/ticks');
    const expect = tick.expect;
    if (!isRecord(expect) || !Object.keys(expect).length) fail('expect needs emits, return, state or sounds', path + '/expect');
    for (const key of Object.keys(expect)) if (!EXPECT_KEYS.has(key)) fail('Unknown expect field: ' + key, path + '/expect/' + key);
    if (expect.emits !== undefined && (!Array.isArray(expect.emits) || expect.emits.length > 256
      || !expect.emits.every((emit) => Array.isArray(emit) && emit.length === 2 && emit.every(isI32)))) {
      fail('emits must list [channel, value] pairs of i32 values', path + '/expect/emits');
    }
    if (expect.return !== undefined && !isI32(expect.return)) fail('return must be an i32 value', path + '/expect/return');
    const expectState = expect.state === undefined ? undefined : stateValues(expect.state, path + '/expect/state');
    if (expect.sounds !== undefined) {
      if (!soundNames.size) fail('This project declares no sound bindings', path + '/expect/sounds');
      if (!Array.isArray(expect.sounds)) fail('sounds lists sound names', path + '/expect/sounds');
      for (const [position, name] of expect.sounds.entries()) {
        if (!soundNames.has(name)) fail('Unknown sound: ' + name, path + '/expect/sounds/' + position);
      }
    }
    return {
      inputs: [...inputs],
      ...(tick.repeat === undefined ? {} : { repeat }),
      expect: {
        ...(expect.emits === undefined ? {} : { emits: expect.emits.map(([channel, value]) => [channel, value]) }),
        ...(expect.return === undefined ? {} : { return: expect.return }),
        ...(expectState === undefined ? {} : { state: expectState }),
        ...(expect.sounds === undefined ? {} : { sounds: [...expect.sounds] }),
      },
    };
  });
  return { name: input.name, ...(start === undefined ? {} : { state: start }), ticks };
}

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

function compare(expect, actual) {
  const mismatch = {};
  if ('emits' in expect && !same(expect.emits, actual.emits)) mismatch.emits = true;
  if ('return' in expect && expect.return !== actual.return) mismatch.return = true;
  // State is compared only for the slots the test names.
  if ('state' in expect && Object.entries(expect.state).some(([name, value]) => actual.state?.[name] !== value)) mismatch.state = true;
  if ('sounds' in expect && !same(expect.sounds, actual.sounds)) mismatch.sounds = true;
  return Object.keys(mismatch).length > 0;
}

// Runs one normalized test with an open VM. Returns { name, passed, failures }.
// With a runtime 1.1 contract the state carries over and a VM error ends the
// test, like a stopped player session.
export function runTest(vm, bytecode, test, { fuel = FUEL_PER_TICK, contract } = {}) {
  const failures = [];
  const state = contract?.state ?? null;
  const sounds = contract?.sounds ?? [];
  const stateful = Boolean(state || sounds.length);
  const machine = state ? createStateFeedback(state) : null;
  if (machine && test.state) machine.assign(test.state);
  for (const [index, tick] of test.ticks.entries()) {
    const repeat = tick.repeat ?? 1;
    let actual;
    let failed = null;
    for (let count = 0; count < repeat; count += 1) {
      const inputs = machine ? machine.compose(tick.inputs) : tick.inputs;
      try {
        const { result, events } = vm.run(bytecode, inputs, fuel);
        machine?.commit(events);
        actual = {
          emits: events.map(({ channel, value }) => [channel, value]),
          return: result,
          ...(machine ? { state: machine.values() } : {}),
          ...(sounds.length ? { sounds: soundTriggers(sounds, events).map((binding) => binding.asset) } : {}),
        };
      } catch (error) {
        if (!(error instanceof VmError)) throw error;
        failed = { code: error.code, exceptionCode: error.exceptionCode ?? null, message: error.message };
        break;
      }
    }
    if (failed) {
      failures.push({ tick: index, expected: tick.expect, error: failed, ...(machine ? { state: machine.values() } : {}) });
      if (stateful) break;
      continue;
    }
    if (compare(tick.expect, actual)) failures.push({ tick: index, expected: tick.expect, actual });
  }
  const ticks = test.ticks.reduce((sum, tick) => sum + (tick.repeat ?? 1), 0);
  return { name: test.name, ticks, passed: failures.length === 0, failures };
}
