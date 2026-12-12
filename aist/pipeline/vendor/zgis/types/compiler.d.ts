import type { Capability, Manifest, ZstdCodec } from './common';

export class CompileError extends Error {
  readonly line: number;
  readonly column: number;
  readonly filename: string;
}

/** Compiles ZGIS source text to verified bytecode. */
export function compile(source: string, options?: { filename?: string }): {
  moduleId: string;
  bytecode: Uint8Array;
  models: Map<string, unknown>;
};

export class ProjectError extends Error {
  /** Project file the error belongs to, such as zgis.config.json or src/main.zs. */
  readonly file?: string;
  /** JSON pointer inside the file, such as /player/inputs/0. */
  readonly path?: string;
  readonly line?: number;
  readonly column?: number;
}

export type InputSource = null | 'frame' | 'time.ms' | `key:${string}` | `touch:${string}`;

/** A state slot: the value last emitted on `channel` is read with input(`input`) on the next tick. */
export interface StateSlot {
  name: string;
  channel: number;
  input: number;
  initial: number;
  /** Keep the value on the device between sessions. */
  persist?: boolean;
  /** How to combine with a value another tab saved first (persist only). */
  merge?: 'replace' | 'max' | 'min';
}

/** A sound binding: a nonzero emit on `channel` plays assets/audio/<asset>.wav once per tick. */
export interface SoundBinding {
  channel: number;
  asset: string;
  bus?: 'effects' | 'music' | 'voice';
  gain?: number;
}

/** Player text next to the stage: a label shows the value, a message shows while the value is not 0. */
/** A string, or text per page language; the player falls back to en, then ko. */
export type HudText = string | { ko?: string; en?: string };
export type HudItem = { state: string; label: HudText } | { state: string; message: HudText };

/** zgis.config.json content. */
export interface ProjectConfig {
  $schema?: string;
  gameId?: string;
  buildId?: string;
  keyId?: string;
  capabilities?: { required?: Capability[]; optional?: Capability[] };
  saveSchemaVersion?: number;
  compression?: 'stored' | 'zstd';
  devPort?: number;
  player?: {
    inputs?: InputSource[];
    touchButtons?: Array<{ name: string; label: string }>;
    hud?: HudItem[];
  };
  state?: StateSlot[];
  sounds?: SoundBinding[];
}

export interface NormalizedProjectConfig {
  gameId?: string;
  buildId?: string;
  keyId?: string;
  capabilities: { required: Capability[]; optional: Capability[] };
  saveSchemaVersion: number;
  compression: 'stored' | 'zstd';
  devPort: number;
  player: { inputs: InputSource[]; touchButtons: Array<{ name: string; label: string }>; hud?: HudItem[] };
  state?: Array<Required<Pick<StateSlot, 'name' | 'channel' | 'input' | 'initial'>> & Pick<StateSlot, 'persist' | 'merge'>>;
  sounds?: Array<Required<SoundBinding>>;
}

/** Project content, as returned by readProjectDirectory from @zuku/zgis/package. */
export interface ProjectInput {
  config?: ProjectConfig;
  configPath?: string;
  source: string;
  sourcePath?: string;
  stage?: unknown;
  stagePath?: string;
  scene?: unknown;
  scenePath?: string;
  /** Sound files named by sound bindings. */
  audio?: Array<{ name: string; bytes: Uint8Array }>;
  /** Overrides config.buildId. */
  buildId?: string;
  /** Called with the compiled bytecode, for example to verify it with the VM. */
  verifyBytecode?(bytecode: Uint8Array): void | Promise<void>;
}

export interface PreparedProject {
  manifest: Manifest;
  chunks: Array<{ id: number; kind: number; codec?: number; bytes: Uint8Array }>;
  config: NormalizedProjectConfig;
  moduleId: string;
}

export function readProjectConfig(input: ProjectConfig, options?: { file?: string; hasStage?: boolean }): NormalizedProjectConfig;

/** Builds the manifest and chunk list without signing. */
export function prepareProject(project: ProjectInput): Promise<PreparedProject>;

/** Builds a package and signs it with the publisher private key (CryptoKey). */
export function buildProject(project: ProjectInput & {
  publisher: { keyId: string; privateKey: CryptoKey };
  zstd?: ZstdCodec;
}): Promise<{
  bytes: Uint8Array;
  manifest: Manifest;
  player: NormalizedProjectConfig['player'];
  config: NormalizedProjectConfig;
  sha256: string;
}>;
