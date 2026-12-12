import type { Manifest, Trust, ZstdCodec } from './common';
import type { ProjectInput } from './compiler';

export class PackageError extends Error {
  readonly code: string;
}

/** Random-access reader for a package stored elsewhere. */
export interface PackageSource {
  byteLength: number;
  /** Identifies one immutable object version, such as a strong ETag. */
  version: string;
  read(offset: number, length: number, version: string): { bytes: Uint8Array; version: string } | Promise<{ bytes: Uint8Array; version: string }>;
}

export interface OpenedPackage {
  manifest: Manifest;
  keyId: string;
  readChunk(id: number, options?: { maxDecodedBytes?: number }): Promise<Uint8Array>;
}

export interface OpenOptions extends Trust {
  zstd?: ZstdCodec;
  maxPackageBytes?: number;
}

export function buildPackage(
  manifest: Manifest,
  chunks: Array<{ id: number; kind: number; codec?: number; bytes: Uint8Array; critical?: boolean }>,
  options: { keyId: string; privateKey: CryptoKey; zstd?: ZstdCodec; maxPackageBytes?: number },
): Promise<Uint8Array>;

export function openPackage(bytes: Uint8Array, options: OpenOptions): Promise<OpenedPackage>;
export function openPackageSource(source: PackageSource, options: OpenOptions): Promise<OpenedPackage>;

/** Reads a package over HTTPS (or http on localhost) with byte range requests. */
export function openHttpPackageSource(url: string | URL, options?: {
  signal?: AbortSignal;
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxPackageBytes?: number;
}): Promise<PackageSource>;

/** Reads zgis.config.json, src/main.zs, stage.json and scene.json from a project folder. */
export function readProjectDirectory(root: string): Promise<Required<Pick<ProjectInput, 'config' | 'configPath' | 'source' | 'sourcePath' | 'scene' | 'scenePath' | 'stagePath'>> & Pick<ProjectInput, 'stage'>>;
