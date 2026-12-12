// Fuel is the instruction budget for one tick. Players, `zgis test` and `zgis run`
// all use FUEL_PER_TICK; the VM refuses budgets above MAX_FUEL_PER_TICK.
export const FUEL_PER_TICK = 100_000;
export const MAX_FUEL_PER_TICK = 1_000_000;

export class VmError extends Error {
  constructor(operation, code, exceptionCode) {
    super('ZGIS VM ' + operation + ' failed (' + code + ')');
    Object.assign(this, { name: 'VmError', code, operation, exceptionCode });
  }
}

export async function openVm(wasm) {
  const { instance } = await WebAssembly.instantiate(wasm);
  const vm = instance.exports;

  function writeCode(bytecode) {
    if (!(bytecode instanceof Uint8Array) || bytecode.length === 0 || bytecode.length > 65_536) {
      throw new RangeError('Expected bytecode between 1 and 65536 bytes');
    }
    new Uint8Array(vm.memory.buffer, vm.zgis_code_ptr() >>> 0, bytecode.length).set(bytecode);
  }

  function validateInputs(inputs, fuel) {
    if (!Array.isArray(inputs) || inputs.length > 64
      || !Number.isInteger(fuel) || fuel < 1 || fuel > MAX_FUEL_PER_TICK) {
      throw new RangeError('Invalid inputs or fuel');
    }
    const input = new DataView(vm.memory.buffer, vm.zgis_input_ptr() >>> 0, inputs.length * 4);
    for (const [index, value] of inputs.entries()) {
      if (!Number.isInteger(value) || value < -0x8000_0000 || value > 0x7fff_ffff) {
        throw new RangeError('Expected i32 input at index ' + index);
      }
      input.setInt32(index * 4, value, true);
    }
  }

  function readResult(code) {
    if (code) throw new VmError('run', code, code === 17 ? vm.zgis_exception_code?.() : undefined);
    const length = vm.zgis_output_len() >>> 0;
    if (length > 256) throw new RangeError('Invalid VM output count');
    const output = new DataView(vm.memory.buffer, vm.zgis_output_ptr() >>> 0, length * 8);
    const events = Array.from({ length }, (_, index) => ({
      channel: output.getInt32(index * 8, true),
      value: output.getInt32(index * 8 + 4, true),
    }));
    return { result: vm.zgis_result(), events };
  }

  return {
    verify(bytecode) {
      writeCode(bytecode);
      const code = vm.zgis_verify(bytecode.length);
      if (code) throw new VmError('verify', code);
    },
    run(bytecode, inputs = [], fuel = FUEL_PER_TICK) {
      writeCode(bytecode);
      validateInputs(inputs, fuel);
      return readResult(vm.zgis_run(bytecode.length, inputs.length, fuel));
    },
    load(bytecode) {
      writeCode(bytecode);
      const code = vm.zgis_load(bytecode.length);
      if (code) throw new VmError('load', code);
    },
    step(inputs = [], fuel = FUEL_PER_TICK) {
      validateInputs(inputs, fuel);
      return readResult(vm.zgis_step(inputs.length, fuel));
    },
  };
}

function abi(version) {
  if (typeof version !== 'string' || !/^\d+\.\d+$/.test(version)) {
    throw new TypeError('Invalid renderer ABI version');
  }
  return version.split('.').map(Number);
}

function compareAbi(a, b) {
  return a[0] - b[0] || a[1] - b[1];
}

export function selectRenderer(candidates, observed) {
  return candidates.find((candidate) => observed.some((adapter) => {
    if (adapter.id !== candidate.id) return false;
    const version = abi(adapter.abi);
    return compareAbi(abi(candidate.abiMin), version) <= 0
      && compareAbi(version, abi(candidate.abiMaxExclusive)) < 0
      && candidate.features.every((feature) => adapter.features.includes(feature))
      && Object.entries(candidate.limits ?? {}).every(
        ([name, minimum]) => Number.isFinite(adapter.limits?.[name]) && adapter.limits[name] >= minimum,
      );
  }));
}
