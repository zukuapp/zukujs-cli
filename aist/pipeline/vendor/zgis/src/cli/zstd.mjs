// Zstandard support is loaded only when a project asks for zstd compression,
// so stored packages build on any supported Node.js release.
export async function nodeZstd() {
  const zlib = await import('node:zlib');
  if (typeof zlib.zstdCompressSync !== 'function' || typeof zlib.zstdDecompressSync !== 'function') return undefined;
  return {
    compress(bytes) {
      return zlib.zstdCompressSync(bytes);
    },
    decompress(bytes, maxOutputLength) {
      return zlib.zstdDecompressSync(bytes, {
        maxOutputLength,
        params: { [zlib.constants.ZSTD_d_windowLogMax]: 25 },
      });
    },
  };
}
