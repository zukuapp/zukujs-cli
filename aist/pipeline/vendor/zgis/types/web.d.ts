import type { Capability, Manifest, TickResult, Trust } from './common';
import type { PackageSource } from './package';
import type { WorldSnapshot } from './world';

export interface WebGameOptions {
  canvas: HTMLCanvasElement;
  /** Package bytes. Pass bytes or source. */
  bytes?: Uint8Array;
  /** Package reader, for example from openHttpPackageSource. */
  source?: PackageSource;
  /** zgis_vm.wasm bytes. */
  wasm: Uint8Array | ArrayBuffer;
  trust: Trust;
  /** Capabilities this page grants. A package that requires a capability outside this list does not open. */
  allowedCapabilities?: Capability[];
}

export interface WebGame {
  manifest: Manifest;
  renderer: { id: string; abi: string; features: string[] };
  step(inputs?: number[]): TickResult & { world: WorldSnapshot };
  draw(frame: { background: [number, number, number]; rects: Array<{ x: number; y: number; width: number; height: number; color: [number, number, number] }> }): boolean;
  readAsset(id: number, limit: number): Promise<Uint8Array>;
  close(): void;
}

export interface WebPlaySession {
  manifest: Manifest;
  renderer: { id: string; abi: string; features: string[] };
  /**
   * Runs one tick and draws the signed 2D stage. For packages with state slots
   * or sound bindings, `state` holds the state values after the tick and
   * `sounds` the sound names that played on it.
   */
  step(inputs?: number[]): TickResult & { world: WorldSnapshot; presented: boolean; state?: Record<string, number>; sounds?: string[] };
  /** Present for packages with state slots. */
  state?: {
    values(): Record<string, number>;
    /** Back to the initial values and tick 0. Persistent values stay unless keepPersistent is false. */
    reset(options?: { keepPersistent?: boolean }): Promise<void>;
    /** True after a tick error; step works again after reset. */
    readonly halted: boolean;
  };
  /** Ends the session and stores pending persistent values. */
  close(): Promise<void>;
}

/** Opens a signed package on a WebGL 2 canvas. Needs a secure context (HTTPS or localhost). */
export function openWebGame(options: WebGameOptions): Promise<WebGame>;

/**
 * Opens a package that draws through its signed 2D stage. Packages with state
 * slots carry their state from tick to tick; persistent slots are stored when
 * allowedCapabilities includes save.local, and sound bindings play when it
 * includes audio.play (after the first key, pointer or touch input on the page).
 */
export function openWebPlaySession(options: WebGameOptions): Promise<WebPlaySession>;

export function readWebStage(stage: unknown): {
  width: number;
  height: number;
  frame(events: TickResult['events']): { background: [number, number, number]; rects: Array<{ x: number; y: number; width: number; height: number; color: [number, number, number] }> };
};

/** Renderer profile ID for web packages with a 2D stage. */
export const webStageProfile: string;
