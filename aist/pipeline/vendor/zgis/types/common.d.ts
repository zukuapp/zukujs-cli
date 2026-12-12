/**
 * Host capability names a ZGIS package can declare. save.local stores
 * persistent state slots, audio.play plays sound bindings. state.feedback is
 * added by zgis build for packages with state slots.
 */
export type Capability = 'graphics.draw' | 'input.read' | 'save.local' | 'audio.play' | 'state.feedback';

/** Signed package manifest as read from a .zwf file. */
export interface Manifest {
  profile: 'zgis';
  metaVersion: string;
  language: string;
  bytecodeVersion: string;
  hostAbi: string;
  gameId: string;
  buildId: string;
  entry: { module: number; scene: number };
  bootstrap: number[];
  rendererBackends: Array<{ id: string; abiMin: string; abiMaxExclusive: string; features: string[]; tier: string; limits?: Record<string, number> }>;
  capabilities: { required: Capability[]; optional: Capability[] };
  saveSchemaVersion: number;
  extensions?: Record<string, unknown>;
}

/** One emit(channel, value) call from main. */
export interface EmitEvent {
  channel: number;
  value: number;
}

/** Result of one tick. */
export interface TickResult {
  result: number;
  events: EmitEvent[];
}

/** Trusted signing keys for opening packages. */
export interface Trust {
  /** Returns the public key (CryptoKey) for a key ID, or null when the key is not trusted. */
  resolveKey(keyId: string): CryptoKey | null | Promise<CryptoKey | null>;
  /** Optional extra check on the package metadata before the package opens. */
  authorizeManifest?(manifest: Manifest, keyId: string): boolean | Promise<boolean>;
}

/** Zstandard codec supplied by the caller for packages with zstd chunks. */
export interface ZstdCodec {
  compress?(bytes: Uint8Array, maxOutputLength: number): Uint8Array | Promise<Uint8Array>;
  decompress?(bytes: Uint8Array, maxOutputLength: number): Uint8Array | Promise<Uint8Array>;
}
