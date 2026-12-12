import { readFile } from 'node:fs/promises';
import { openVm } from '../runtime.mjs';

export { openVm, VmError, FUEL_PER_TICK, MAX_FUEL_PER_TICK } from '../runtime.mjs';

const wasmUrl = new URL('../../wasm/zgis_vm.wasm', import.meta.url);

// The ZGIS VM WebAssembly module shipped with this package.
export async function readVmWasm() {
  return new Uint8Array(await readFile(wasmUrl));
}

// Opens the VM shipped with this package.
export async function openPackagedVm() {
  return openVm(await readVmWasm());
}
