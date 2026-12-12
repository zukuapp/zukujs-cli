import type { TickResult } from './common';

/** Instruction budget for one tick used by the zgis players, zgis test and zgis run. */
export const FUEL_PER_TICK: 100000;
/** Largest budget the VM accepts for one tick. */
export const MAX_FUEL_PER_TICK: 1000000;

export class VmError extends Error {
  readonly code: number;
  readonly operation: 'verify' | 'load' | 'run';
  /** Value passed to throw in the script, when the tick ended with an uncaught throw. */
  readonly exceptionCode?: number;
}

export interface Vm {
  verify(bytecode: Uint8Array): void;
  /** Runs one tick of bytecode with fresh state. */
  run(bytecode: Uint8Array, inputs?: number[], fuel?: number): TickResult;
  /** Loads bytecode for step(). */
  load(bytecode: Uint8Array): void;
  /** Runs one tick of the loaded bytecode with fresh state. */
  step(inputs?: number[], fuel?: number): TickResult;
}

export function openVm(wasm: Uint8Array | ArrayBuffer): Promise<Vm>;

/** zgis_vm.wasm shipped with this package. */
export function readVmWasm(): Promise<Uint8Array>;

/** Opens the VM shipped with this package. */
export function openPackagedVm(): Promise<Vm>;
