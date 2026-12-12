// ZGIS 1.0 container reader and writer. Inputs/outputs are host-owned byte arrays.
const HEADER_SIZE = 48;
const ENTRY_SIZE = 96;
const HASH_SIZE = 32;
const SIG_SIZE = 64;
const ED25519 = 1;
const STORED = 0;
const ZSTD = 1;
const CRITICAL = 1;
const MAX_MANIFEST = 256 * 1024;
const MAX_ENTRIES = 8192;
const MAX_CHUNK = 32 * 1024 * 1024;
const MAX_IN_FLIGHT = 64 * 1024 * 1024;
const DEFAULT_MAX_PACKAGE = 256 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const magic = encoder.encode('ZGIS');
const domain = encoder.encode('ZGIS-PACKAGE-1\0');

export class PackageError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PackageError';
    this.code = code;
  }
}

function require(condition, message, code = 'PackageRejected') {
  if (!condition) throw new PackageError(code, message);
}

function equal(a, b) {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

function signedBytes(bytes, end) {
  const input = new Uint8Array(domain.length + end);
  input.set(domain);
  input.set(bytes.subarray(0, end), domain.length);
  return input;
}

function view(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function readSize(source, offset, max) {
  const size = source.getBigUint64(offset, true);
  require(size <= BigInt(max), 'File offset or length exceeds its limit');
  return Number(size);
}

function align8(value) {
  return Math.ceil(value / 8) * 8;
}

function isRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function jcs(value, depth = 0) {
  require(depth <= 64, 'Manifest nesting exceeds its limit');
  if (typeof value === 'string') {
    require(value.isWellFormed(), 'Manifest contains malformed Unicode');
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    require(Number.isFinite(value), 'Manifest contains a non-finite number');
    return JSON.stringify(value);
  }
  if (typeof value === 'boolean' || value === null) return JSON.stringify(value);
  if (Array.isArray(value)) {
    return '[' + Array.from(value, item => jcs(item, depth + 1)).join(',') + ']';
  }
  require(isRecord(value), 'Manifest values must be JSON data');
  return '{' + Object.keys(value).sort().map(key =>
    jcs(key, depth + 1) + ':' + jcs(value[key], depth + 1),
  ).join(',') + '}';
}

function parseManifest(bytes) {
  let json;
  let data;
  try {
    json = decoder.decode(bytes);
    data = JSON.parse(json);
  } catch {
    throw new PackageError('PackageRejected', 'Invalid UTF-8 or JSON in manifest');
  }
  // Exact canonical input also detects duplicate names disappeared by JSON.parse.
  require(jcs(data) === json, 'Manifest must use canonical JSON with unique keys');
  return data;
}

function isText(value) {
  return typeof value === 'string' && value.length > 0;
}

function isId(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function uniqueList(values, valid) {
  return Array.isArray(values) && values.every(valid) && new Set(values).size === values.length;
}

function versionParts(value) {
  require(typeof value === 'string' && /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(value),
    'Version must contain an integer major and minor');
  return value.split('.').map(Number);
}

function validateManifest(data, chunks) {
  require(isRecord(data) && data.profile === 'zgis', 'Unsupported manifest profile');
  require(data.metaVersion === '1.0', 'Unsupported manifest version', 'UnsupportedVersion');
  for (const field of ['language', 'bytecodeVersion', 'hostAbi']) versionParts(data[field]);
  require(isText(data.gameId) && isText(data.buildId), 'Missing game or build ID');
  require(Number.isSafeInteger(data.saveSchemaVersion) && data.saveSchemaVersion >= 1,
    'Invalid save schema version');
  require(isRecord(data.entry) && chunks.get(data.entry.module)?.kind === 1 &&
    chunks.get(data.entry.scene)?.kind === 2, 'Invalid entry module or scene');
  require(uniqueList(data.bootstrap, isId) && data.bootstrap.includes(data.entry.module) &&
    data.bootstrap.includes(data.entry.scene), 'Invalid bootstrap list');
  for (const id of data.bootstrap) {
    require((chunks.get(id)?.flags & CRITICAL) === CRITICAL, 'Bootstrap chunk is missing or optional');
  }
  require(Array.isArray(data.rendererBackends) && data.rendererBackends.length > 0,
    'Missing renderer backends');
  const rendererIds = new Set();
  for (const backend of data.rendererBackends) {
    require(isRecord(backend) && isText(backend.id) && !rendererIds.has(backend.id) &&
      isText(backend.tier) && uniqueList(backend.features, isText), 'Invalid renderer profile');
    const [minMajor, minMinor] = versionParts(backend.abiMin);
    const [maxMajor, maxMinor] = versionParts(backend.abiMaxExclusive);
    require(maxMajor > minMajor || maxMajor === minMajor && maxMinor > minMinor,
      'Empty renderer ABI range');
    rendererIds.add(backend.id);
  }
  const caps = data.capabilities;
  require(isRecord(caps) && uniqueList(caps.required, isText) && uniqueList(caps.optional, isText),
    'Invalid capability declarations');
  const optional = new Set(caps.optional);
  require(!caps.required.some(capability => optional.has(capability)), 'Capability declared twice');
  if (data.cloud !== undefined) {
    require(isRecord(data.cloud) && typeof data.cloud.required === 'boolean' &&
      Number.isSafeInteger(data.cloud.protocolMajor) && data.cloud.protocolMajor >= 1 &&
      (data.cloud.functions === undefined || uniqueList(data.cloud.functions, isText)) &&
      (data.cloud.topicKinds === undefined || uniqueList(data.cloud.topicKinds, isText)),
      'Invalid Cloud metadata');
  }
}

function freezeJson(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeJson(child);
    Object.freeze(value);
  }
  return value;
}

async function sha(bytes) {
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
}

function checkFileLimit(limit) {
  require(Number.isSafeInteger(limit) && limit >= HEADER_SIZE, 'Invalid package size limit');
}

function checkKeyId(keyId) {
  require(typeof keyId === 'string' && keyId.isWellFormed(), 'Invalid signing key ID');
  const encoded = encoder.encode(keyId);
  require(encoded.length >= 1 && encoded.length <= 128, 'Invalid signing key ID length');
  return encoded;
}

function knownKind(kind) {
  return kind >= 1 && kind <= 7;
}

function supportedCodec(codec, zstd) {
  return codec === STORED || codec === ZSTD && typeof zstd?.decompress === 'function';
}

// A host-supplied zstd codec enforces the supplied output limit while decoding.
// Keep codec 0 (stored) for hosts without a bounded zstd decoder.
export async function buildPackage(
  manifest,
  chunks,
  { keyId, privateKey, zstd, maxPackageBytes = DEFAULT_MAX_PACKAGE } = {},
) {
  checkFileLimit(maxPackageBytes);
  const keyBytes = checkKeyId(keyId);
  require(privateKey?.type === 'private' && privateKey.algorithm?.name === 'Ed25519',
    'Ed25519 private key required');
  const manifestBytes = encoder.encode(jcs(manifest));
  require(manifestBytes.length <= MAX_MANIFEST, 'Manifest exceeds its limit');
  manifest = parseManifest(manifestBytes);
  require(Array.isArray(chunks) && chunks.length > 0 && chunks.length <= MAX_ENTRIES,
    'Chunk count exceeds its limit');
  const entries = new Map();
  const bootstrap = new Set(Array.isArray(manifest.bootstrap) ? manifest.bootstrap : []);
  let uncompressedTotal = 0;
  for (const chunk of chunks) {
    require(chunk && isId(chunk.id) && !entries.has(chunk.id), 'Invalid or duplicate chunk ID');
    require(Number.isInteger(chunk.kind) && knownKind(chunk.kind), 'Invalid chunk kind');
    require(chunk.bytes instanceof Uint8Array && chunk.bytes.byteLength <= MAX_CHUNK,
      'Invalid or oversized chunk');
    require(chunk.codec === undefined || chunk.codec === STORED || chunk.codec === ZSTD,
      'Unsupported chunk codec', 'UnsupportedCodec');
    uncompressedTotal += chunk.bytes.byteLength;
    require(uncompressedTotal <= maxPackageBytes, 'Decoded package exceeds its limit');
    entries.set(chunk.id, {
      id: chunk.id, kind: chunk.kind, codec: chunk.codec ?? STORED,
      flags: bootstrap.has(chunk.id) || chunk.critical === true ? CRITICAL : 0,
      bytes: Uint8Array.from(chunk.bytes),
    });
  }
  validateManifest(manifest, entries);
  const indexOffset = align8(HEADER_SIZE + manifestBytes.length);
  const signatureOffset = indexOffset + ENTRY_SIZE * entries.size;
  const signatureEnd = signatureOffset + 4 + keyBytes.length + SIG_SIZE;
  let fileLength = signatureEnd;
  const ordered = [...entries.values()].sort((a, b) => a.id - b.id);
  for (const entry of ordered) {
    entry.stored = entry.bytes;
    if (entry.codec === ZSTD) {
      require(typeof zstd?.compress === 'function', 'Zstandard encoder unavailable', 'UnsupportedCodec');
      const compressed = await zstd.compress(entry.bytes.slice(), MAX_CHUNK);
      require(compressed instanceof Uint8Array, 'Zstandard encoder returned invalid bytes');
      if (compressed.length < entry.bytes.length) entry.stored = Uint8Array.from(compressed);
      else entry.codec = STORED;
    }
    entry.offset = fileLength;
    fileLength += entry.stored.length;
    require(fileLength <= maxPackageBytes, 'Stored package exceeds its limit');
  }
  const output = new Uint8Array(fileLength);
  const header = view(output);
  output.set(magic);
  header.setUint16(4, 1, true);
  header.setUint32(8, manifestBytes.length, true);
  header.setUint32(12, entries.size, true);
  header.setBigUint64(16, BigInt(indexOffset), true);
  header.setBigUint64(24, BigInt(fileLength), true);
  header.setBigUint64(32, BigInt(signatureOffset), true);
  header.setUint32(40, signatureEnd - signatureOffset, true);
  output.set(manifestBytes, HEADER_SIZE);
  for (const [i, entry] of ordered.entries()) {
    const row = indexOffset + i * ENTRY_SIZE;
    header.setUint32(row, entry.id, true);
    header.setUint16(row + 4, entry.kind, true);
    header.setUint8(row + 6, entry.codec);
    header.setUint8(row + 7, entry.flags);
    header.setBigUint64(row + 8, BigInt(entry.offset), true);
    header.setBigUint64(row + 16, BigInt(entry.stored.length), true);
    header.setBigUint64(row + 24, BigInt(entry.bytes.length), true);
    const storedHash = await sha(entry.stored);
    output.set(storedHash, row + 32);
    output.set(entry.codec === STORED ? storedHash : await sha(entry.bytes), row + 64);
    output.set(entry.stored, entry.offset);
  }
  header.setUint16(signatureOffset, ED25519, true);
  header.setUint16(signatureOffset + 2, keyBytes.length, true);
  output.set(keyBytes, signatureOffset + 4);
  const signatureStart = signatureEnd - SIG_SIZE;
  const signature = new Uint8Array(await globalThis.crypto.subtle.sign(
    'Ed25519', privateKey, signedBytes(output, signatureStart),
  ));
  require(signature.length === SIG_SIZE, 'Invalid Ed25519 signature length');
  output.set(signature, signatureStart);
  return output;
}

export async function openPackage(
  input,
  options = {},
) {
  const { maxPackageBytes = DEFAULT_MAX_PACKAGE } = options;
  checkFileLimit(maxPackageBytes);
  require(input instanceof Uint8Array && input.byteLength >= HEADER_SIZE &&
    input.byteLength <= maxPackageBytes, 'Invalid package size');
  // Snapshot the full-buffer overload before yielding to untrusted application code.
  const snapshot = Uint8Array.from(input);
  const version = 'buffer-snapshot';
  return openPackageSource({
    byteLength: snapshot.length,
    version,
    read: (offset, length) => ({ bytes: snapshot.subarray(offset, offset + length), version }),
  }, options);
}

// The transport pins every range to the same immutable object version or strong ETag.
export async function openPackageSource(
  source,
  { resolveKey, authorizeManifest, zstd, maxPackageBytes = DEFAULT_MAX_PACKAGE } = {},
) {
  checkFileLimit(maxPackageBytes);
  require(source && typeof source.read === 'function' && isText(source.version) &&
    Number.isSafeInteger(source.byteLength) && source.byteLength >= HEADER_SIZE &&
    source.byteLength <= maxPackageBytes, 'Invalid package source');
  require(typeof resolveKey === 'function', 'Trusted signing key resolver required', 'UntrustedKey');
  const { byteLength, version } = source;
  async function read(offset, length) {
    const reply = await source.read(offset, length, version);
    require(reply?.version === version, 'Package object changed during read', 'PackageVersionChanged');
    require(reply.bytes instanceof Uint8Array && reply.bytes.length === length,
      'Incomplete or oversized package range');
    return Uint8Array.from(reply.bytes);
  }

  const prefix = await read(0, HEADER_SIZE);
  let header = view(prefix);
  require(equal(prefix.subarray(0, 4), magic), 'Not a ZGIS container');
  require(header.getUint16(4, true) === 1 && header.getUint16(6, true) === 0,
    'Unsupported container version', 'UnsupportedVersion');
  require(header.getUint32(44, true) === 0, 'Nonzero reserved header field');
  const manifestLength = header.getUint32(8, true);
  const count = header.getUint32(12, true);
  require(manifestLength >= 2 && manifestLength <= MAX_MANIFEST, 'Invalid manifest length');
  require(count > 0 && count <= MAX_ENTRIES, 'Invalid chunk count');
  const indexOffset = readSize(header, 16, byteLength);
  const fileLength = readSize(header, 24, byteLength);
  const signatureOffset = readSize(header, 32, byteLength);
  const signatureLength = header.getUint32(40, true);
  const manifestEnd = HEADER_SIZE + manifestLength;
  const signatureEnd = signatureOffset + signatureLength;
  require(fileLength === byteLength && indexOffset === align8(manifestEnd) &&
    signatureOffset === indexOffset + ENTRY_SIZE * count &&
    signatureLength >= 69 && signatureLength <= 196 && signatureEnd <= fileLength,
    'Invalid offsets or length in header');
  const bytes = new Uint8Array(signatureEnd);
  bytes.set(prefix);
  bytes.set(await read(HEADER_SIZE, signatureEnd - HEADER_SIZE), HEADER_SIZE);
  header = view(bytes);
  require(bytes.subarray(manifestEnd, indexOffset).every(value => value === 0),
    'Nonzero manifest padding');
  const algorithm = header.getUint16(signatureOffset, true);
  const keyLength = header.getUint16(signatureOffset + 2, true);
  require(algorithm === ED25519 && keyLength > 0 && keyLength <= 128 &&
    signatureLength === 4 + keyLength + SIG_SIZE, 'Invalid signature header');
  const signatureStart = signatureEnd - SIG_SIZE;
  let keyId;
  try {
    keyId = decoder.decode(bytes.subarray(signatureOffset + 4, signatureStart));
  } catch {
    throw new PackageError('PackageRejected', 'Signing key ID is not valid UTF-8');
  }
  const publicKey = await resolveKey(keyId);
  require(publicKey?.type === 'public' && publicKey.algorithm?.name === 'Ed25519',
    'Unknown Ed25519 signing key', 'UntrustedKey');
  require(await globalThis.crypto.subtle.verify(
    'Ed25519', publicKey, bytes.subarray(signatureStart, signatureEnd), signedBytes(bytes, signatureStart),
  ), 'Package signature does not verify', 'InvalidSignature');

  const manifest = freezeJson(parseManifest(bytes.subarray(HEADER_SIZE, manifestEnd)));
  if (authorizeManifest !== undefined) {
    require(typeof authorizeManifest === 'function' && await authorizeManifest(manifest, keyId) === true,
      'Signing key is not authorized for the game', 'UntrustedKey');
  }
  const entries = new Map();
  let dataEnd = signatureEnd;
  let previousId = -1;
  let decodedTotal = 0;
  const sequence = [];
  for (let i = 0; i < count; i++) {
    const row = indexOffset + i * ENTRY_SIZE;
    const id = header.getUint32(row, true);
    const kind = header.getUint16(row + 4, true);
    const codec = header.getUint8(row + 6);
    const flags = header.getUint8(row + 7);
    const offset = readSize(header, row + 8, fileLength);
    const storedLength = readSize(header, row + 16, MAX_CHUNK);
    const decodedLength = readSize(header, row + 24, MAX_CHUNK);
    require((flags & ~CRITICAL) === 0 && id > previousId,
      'Invalid flags or chunk ID order');
    require(offset >= signatureEnd && offset <= fileLength - storedLength,
      'Chunk range outside file');
    require(codec !== STORED || storedLength === decodedLength, 'Invalid stored chunk length');
    if (flags & CRITICAL) {
      require(knownKind(kind) && supportedCodec(codec, zstd), 'Unsupported required chunk',
        'UnsupportedCodec');
    }
    decodedTotal += decodedLength;
    require(decodedTotal <= maxPackageBytes, 'Decoded package exceeds its limit');
    const entry = { kind, codec, flags, offset, storedLength, decodedLength, row };
    entries.set(id, entry);
    sequence.push(entry);
    previousId = id;
  }
  // Physical chunk order is independent of ID ordering.
  sequence.sort((a, b) => a.offset - b.offset || a.storedLength - b.storedLength);
  for (const entry of sequence) {
    require(entry.offset === dataEnd, 'Overlapping chunks or unindexed data');
    dataEnd += entry.storedLength;
  }
  require(dataEnd === fileLength, 'Package contains trailing unindexed data');
  validateManifest(manifest, entries);

  let inFlight = 0;
  async function readChunk(id, { kind, maxDecodedBytes } = {}) {
    const entry = entries.get(id);
    require(entry, 'Unknown chunk ID', 'ChunkNotFound');
    if (kind !== undefined) {
      require(entry.kind === kind, 'Unexpected chunk kind', 'InvalidChunk');
    }
    if (maxDecodedBytes !== undefined) {
      require(Number.isSafeInteger(maxDecodedBytes) && maxDecodedBytes >= 0,
        'Invalid chunk limit', 'ResourceLimit');
      require(entry.decodedLength <= maxDecodedBytes, 'Requested chunk exceeds the host limit', 'ChunkTooLarge');
    }
    require(knownKind(entry.kind) && supportedCodec(entry.codec, zstd),
      'Unsupported optional chunk', 'UnsupportedCodec');
    const { offset, storedLength, decodedLength, codec, row } = entry;
    const workingBytes = codec === STORED ? storedLength : storedLength + decodedLength;
    require(inFlight + workingBytes <= MAX_IN_FLIGHT, 'Chunk decode budget exhausted', 'ResourceLimit');
    inFlight += workingBytes;
    try {
      const stored = storedLength ? await read(offset, storedLength) : new Uint8Array();
      const storedHash = await sha(stored);
      require(equal(storedHash, bytes.subarray(row + 32, row + 32 + HASH_SIZE)),
        'Stored chunk digest does not verify', 'InvalidChunk');
      let decoded;
      try {
        decoded = codec === STORED ? stored : await zstd.decompress(stored, decodedLength);
      } catch {
        throw new PackageError('InvalidChunk', 'Chunk decompression failed');
      }
      require(decoded instanceof Uint8Array && decoded.length === decodedLength,
        'Decoded chunk size does not match index', 'InvalidChunk');
      const result = codec === STORED ? stored : Uint8Array.from(decoded);
      require(equal(codec === STORED ? storedHash : await sha(result),
        bytes.subarray(row + 64, row + 64 + HASH_SIZE)),
      'Decoded chunk digest does not verify', 'InvalidChunk');
      return result;
    } finally {
      inFlight -= workingBytes;
    }
  }

  return { manifest, keyId, readChunk };
}
