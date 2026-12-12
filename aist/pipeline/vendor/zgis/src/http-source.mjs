import { PackageError } from './package.mjs';

const DEFAULT_MAX_PACKAGE = 256 * 1024 * 1024;
const MAX_RANGE = 32 * 1024 * 1024;
const STRONG_ETAG = /^"[\x21\x23-\x7e\x80-\xff]*"$/;
const CONTENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+)$/;

function require(condition, message, code = 'PackageTransportError') {
  if (!condition) throw new PackageError(code, message);
}

function urlForPackage(value) {
  let address;
  try {
    address = new URL(value, globalThis.location?.href);
  } catch {
    throw new PackageError('PackageTransportError', 'Invalid package URL');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname);
  require(address.protocol === 'https:' || address.protocol === 'http:' && loopback,
    'Package URL must use HTTPS or local loopback');
  require(!address.username && !address.password && !address.hash, 'Invalid package URL');
  return address.href;
}

function unencoded(response) {
  const encoding = response.headers.get('content-encoding');
  return encoding === null || encoding.toLowerCase() === 'identity';
}

function lengthHeader(response) {
  const text = response.headers.get('content-length');
  return text !== null && /^\d+$/.test(text) ? Number(text) : null;
}

async function discard(response) {
  await response.body?.cancel().catch(() => {});
}

async function readExact(response, length) {
  require(response.body, 'Package range is missing its body');
  const reader = response.body.getReader();
  const bytes = new Uint8Array(length);
  let offset = 0;
  let done = false;
  try {
    while (!done) {
      const read = await reader.read();
      done = read.done;
      if (!done) {
        require(read.value instanceof Uint8Array && read.value.length <= length - offset,
          'Response exceeds the requested range');
        bytes.set(read.value, offset);
        offset += read.value.length;
      }
    }
    require(offset === length, 'Response does not cover the requested range');
    return bytes;
  } finally {
    if (!done) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// The byte-serving endpoint must return identity-encoded ranges with an
// exposed strong ETag and Content-Range. This source does not issue credentials
// or open redirects. Configure a trusted host URL outside of guest code.
export async function openHttpPackageSource(url, {
  signal, fetch: fetchRequest = globalThis.fetch, timeoutMs = 15_000,
  maxPackageBytes = DEFAULT_MAX_PACKAGE,
} = {}) {
  const address = urlForPackage(url);
  require(Number.isSafeInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= 120_000,
    'Invalid request timeout');
  require(Number.isSafeInteger(maxPackageBytes) && maxPackageBytes >= 48,
    'Invalid package size limit');
  const send = (method, headers) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    return fetchRequest(address, {
      method, headers, credentials: 'omit', redirect: 'error', cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  };
  const metadata = await send('HEAD');
  try {
    const byteLength = lengthHeader(metadata);
    const version = metadata.headers.get('etag');
    require(metadata.status === 200 && unencoded(metadata) &&
      Number.isSafeInteger(byteLength) && byteLength >= 48 && byteLength <= maxPackageBytes,
    'Package server did not expose a supported size');
    require(version !== null && STRONG_ETAG.test(version), 'Package server did not provide a strong ETag',
      'PackageVersionUnavailable');

    return Object.freeze({
      byteLength,
      version,
      async read(offset, length, expectedVersion) {
        require(expectedVersion === version, 'Package object changed during read', 'PackageVersionChanged');
        require(Number.isSafeInteger(offset) && Number.isSafeInteger(length) &&
          offset >= 0 && length > 0 && length <= MAX_RANGE && offset <= byteLength - length,
        'Invalid HTTP package range');
        const end = offset + length - 1;
        const response = await send('GET', { Range: 'bytes=' + offset + '-' + end, 'If-Match': version });
        try {
          require(response.status !== 412 && response.status !== 416,
            'Package object changed during read', 'PackageVersionChanged');
          require(response.status === 206 && unencoded(response), 'Package server must return an identity-encoded range');
          require(response.headers.get('etag') === version,
            'Package object changed during read', 'PackageVersionChanged');
          const match = CONTENT_RANGE.exec(response.headers.get('content-range') ?? '');
          require(match && Number(match[1]) === offset && Number(match[2]) === end &&
            Number(match[3]) === byteLength, 'Server returned a different byte range');
          const declared = lengthHeader(response);
          require(declared === null || declared === length, 'Server returned the wrong range length');
        } catch (error) {
          await discard(response);
          throw error;
        }
        return { bytes: await readExact(response, length), version };
      },
    });
  } finally {
    await discard(metadata);
  }
}
