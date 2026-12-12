// Project helpers shared by check, build, export, test and dev.
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { CONFIG_FILE, ProjectError, buildProject, prepareProject, readProjectDirectory } from '../project-builder.mjs';
import { openVm, VmError } from '../runtime.mjs';
import { createProjectKey, hasProjectKey, loadProjectKey } from './keys.mjs';
import { nodeZstd } from './zstd.mjs';

export const PACKAGE_ROOT = new URL('../../', import.meta.url);
export const WASM_URL = new URL('wasm/zgis_vm.wasm', PACKAGE_ROOT);

let packageInfo;
export async function sdkPackage() {
  packageInfo ??= JSON.parse(await readFile(new URL('package.json', PACKAGE_ROOT), 'utf8'));
  return packageInfo;
}

let wasmBytes;
export async function vmWasm() {
  wasmBytes ??= new Uint8Array(await readFile(WASM_URL));
  return wasmBytes;
}

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

export function diagnostic(error) {
  if (error instanceof ProjectError) {
    return {
      file: error.file ?? null, line: error.line ?? null, column: error.column ?? null,
      ...(error.path ? { path: error.path } : {}), message: error.message,
    };
  }
  if (error instanceof VmError) return { file: null, line: null, column: null, message: error.message, code: error.code };
  return { file: null, line: null, column: null, message: error.message };
}

export { formatDiagnostic } from '../player/diagnostic.mjs';

export async function loadProject(root) {
  try {
    await readFile(join(root, CONFIG_FILE));
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new UsageError('No ' + CONFIG_FILE + ' in ' + root + '. Run the command in a project folder or pass --cwd.');
    }
    throw error;
  }
  return readProjectDirectory(root);
}

// Compiles the project and verifies the bytecode with the packaged VM.
export async function checkProject(root) {
  const project = await loadProject(root);
  const vm = await openVm(await vmWasm());
  const prepared = await prepareProject({
    ...project,
    buildId: project.config?.buildId ?? 'check',
    verifyBytecode: (bytecode) => {
      try {
        vm.verify(bytecode);
      } catch (error) {
        throw new ProjectError('Bytecode verification failed: ' + error.message, { file: project.sourcePath, cause: error });
      }
    },
  });
  const bytecode = prepared.chunks.find((chunk) => chunk.id === prepared.manifest.entry.module).bytes;
  return { project, prepared, bytecode };
}

async function writeAtomic(path, bytes) {
  const temporary = join(dirname(path), '.' + Date.now() + '-' + process.pid + '.tmp');
  await writeFile(temporary, bytes, { mode: 0o644 });
  await rename(temporary, path);
}

export async function ensureProjectKey(root, notice) {
  if (!await hasProjectKey(root)) {
    await createProjectKey(root);
    notice?.();
  }
  return loadProjectKey(root);
}

// Builds and signs the project. Returns bytes and metadata without writing.
export async function buildSigned(root, { notice } = {}) {
  const project = await loadProject(root);
  const key = await ensureProjectKey(root, notice);
  const vm = await openVm(await vmWasm());
  const keyId = project.config?.keyId ?? key.keyId;
  const built = await buildProject({
    ...project,
    verifyBytecode: (bytecode) => vm.verify(bytecode),
    publisher: { keyId, privateKey: key.privateKey },
    zstd: project.config?.compression === 'zstd' ? await nodeZstd() : undefined,
  });
  const sdk = await sdkPackage();
  const meta = {
    buildId: built.manifest.buildId,
    gameId: built.manifest.gameId,
    sdkVersion: sdk.version,
    abi: {
      language: built.manifest.language,
      format: built.manifest.metaVersion,
      hostAbi: built.manifest.hostAbi,
      bytecode: built.manifest.bytecodeVersion,
    },
    capabilities: built.manifest.capabilities,
    keyId,
    sha256: built.sha256,
  };
  return { ...built, key, keyId, meta, project };
}

export async function writeBuild(root, out, built) {
  const dir = resolve(root, out);
  await mkdir(dir, { recursive: true });
  await writeAtomic(join(dir, 'game.zwf'), built.bytes);
  await writeAtomic(join(dir, 'game.zwf.sha256'), built.sha256 + '  game.zwf\n');
  await writeAtomic(join(dir, 'build.json'), JSON.stringify(built.meta, null, 2) + '\n');
  return { dir, files: ['game.zwf', 'game.zwf.sha256', 'build.json'].map((name) => relative(root, join(dir, name))) };
}

export { writeAtomic };

// Lists files that `zgis dev` and `check --watch` follow.
export async function watchedFiles(root) {
  const files = [CONFIG_FILE, 'stage.json', 'scene.json'];
  async function walk(dir) {
    let entries;
    try {
      entries = await readdir(join(root, dir), { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && entry.name.endsWith(dir.startsWith('src') ? '.zs' : '.wav')) files.push(path);
    }
  }
  await walk('src');
  await walk(join('assets', 'audio'));
  return files;
}
