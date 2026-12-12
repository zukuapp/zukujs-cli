// Project development keys. `zgis create`, `zgis keygen` and the first build
// write an Ed25519 key pair under .zgis/keys. The key ID is derived from the
// public key, so a new key gets a new ID without editing zgis.config.json.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, webcrypto } from 'node:crypto';

export const KEY_DIR = join('.zgis', 'keys');

function encodePem(name, der) {
  const lines = Buffer.from(der).toString('base64').match(/.{1,64}/g).join('\n');
  return '-----BEGIN ' + name + '-----\n' + lines + '\n-----END ' + name + '-----\n';
}

export function decodePem(pem, kind) {
  const pattern = new RegExp('^-----BEGIN ' + kind + '-----\\s+([A-Za-z0-9+/=\\r\\n]+)\\s*-----END ' + kind + '-----$');
  const match = pattern.exec(String(pem).trim());
  if (!match) throw new Error('Invalid ' + kind.toLowerCase() + ' file');
  return new Uint8Array(Buffer.from(match[1], 'base64'));
}

export function keyIdFor(spki) {
  return 'dev-' + createHash('sha256').update(spki).digest('hex').slice(0, 16);
}

export async function importPublicKey(pem) {
  const spki = decodePem(pem, 'PUBLIC KEY');
  return { spki, keyId: keyIdFor(spki), key: await webcrypto.subtle.importKey('spki', spki, 'Ed25519', true, ['verify']) };
}

async function exists(path) {
  try {
    await readFile(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export async function hasProjectKey(root) {
  return exists(join(root, KEY_DIR, 'private.pem'));
}

// Writes a new key pair. With replace, the old pair is swapped out after the
// new files are complete.
export async function createProjectKey(root, { replace = false } = {}) {
  const dir = join(root, KEY_DIR);
  if (!replace && await hasProjectKey(root)) {
    const error = new Error('A development key already exists');
    error.code = 'KeyExists';
    throw error;
  }
  await mkdir(join(root, '.zgis'), { recursive: true, mode: 0o700 });
  const pair = await webcrypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const privatePem = encodePem('PRIVATE KEY', await webcrypto.subtle.exportKey('pkcs8', pair.privateKey));
  const spki = new Uint8Array(await webcrypto.subtle.exportKey('spki', pair.publicKey));
  const staging = dir + '.new';
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { mode: 0o700 });
  await writeFile(join(staging, 'private.pem'), privatePem, { mode: 0o600, flag: 'wx' });
  await writeFile(join(staging, 'public.pem'), encodePem('PUBLIC KEY', spki), { mode: 0o644, flag: 'wx' });
  await rm(dir, { recursive: true, force: true });
  await rename(staging, dir);
  return { keyId: keyIdFor(spki) };
}

export async function loadProjectKey(root) {
  const dir = join(root, KEY_DIR);
  const publicPem = await readFile(join(dir, 'public.pem'), 'utf8');
  const { spki, keyId, key: publicKey } = await importPublicKey(publicPem);
  const privateKey = await webcrypto.subtle.importKey(
    'pkcs8', decodePem(await readFile(join(dir, 'private.pem'), 'utf8'), 'PRIVATE KEY'), 'Ed25519', false, ['sign'],
  );
  return { keyId, privateKey, publicKey, publicPem, spki };
}
