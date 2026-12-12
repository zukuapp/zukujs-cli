const SAMPLE_RATE = 48_000;
const MAX_FRAMES = SAMPLE_RATE * 12;
const MAX_WAVE_BYTES = 44 + MAX_FRAMES * 4;
const MAX_VOICES = 8;
const BUSES = new Set(['effects', 'music', 'voice']);

// Checks a ZGIS sound asset: 48 kHz 16-bit PCM WAVE, mono or stereo, up to
// 12 seconds, with a plain 44-byte header. Returns { channels, frames }.
export function readWaveInfo(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 44 || bytes.byteLength > MAX_WAVE_BYTES) {
    throw new RangeError('Invalid ZGIS audio asset length');
  }
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const channels = data.getUint16(22, true);
  const blockSize = channels * 2;
  const sampleBytes = bytes.byteLength - 44;
  if (data.getUint32(0) !== 0x52494646 || data.getUint32(4, true) !== bytes.byteLength - 8
    || data.getUint32(8) !== 0x57415645 || data.getUint32(12) !== 0x666d7420
    || data.getUint32(16, true) !== 16 || data.getUint16(20, true) !== 1
    || ![1, 2].includes(channels) || data.getUint32(24, true) !== SAMPLE_RATE
    || data.getUint32(28, true) !== SAMPLE_RATE * blockSize || data.getUint16(32, true) !== blockSize
    || data.getUint16(34, true) !== 16 || data.getUint32(36) !== 0x64617461
    || data.getUint32(40, true) !== sampleBytes || sampleBytes % blockSize !== 0) {
    throw new TypeError('Unsupported ZGIS PCM WAVE asset');
  }
  const frames = sampleBytes / blockSize;
  if (frames < 1 || frames > MAX_FRAMES) throw new RangeError('Invalid ZGIS audio duration');
  return { channels, frames, data, blockSize };
}

function decodeWave(context, bytes) {
  const { channels, frames, data, blockSize } = readWaveInfo(bytes);
  const buffer = context.createBuffer(channels, frames, SAMPLE_RATE);
  for (let channel = 0; channel < channels; channel += 1) {
    const samples = buffer.getChannelData(channel);
    for (let frame = 0; frame < frames; frame += 1) {
      samples[frame] = data.getInt16(44 + frame * blockSize + channel * 2, true) / 32768;
    }
  }
  return buffer;
}

export function openWebAudio(context, readChunk) {
  let closed = false;
  let pending = 0;
  const voices = new Set();
  const buses = new Map();

  function requireOutput() {
    if (closed) throw new Error('Web game audio is closed');
    if (context.state !== 'running') throw new Error('Web audio output is suspended');
  }

  function getBus(name) {
    if (buses.has(name)) return buses.get(name);
    const node = context.createGain();
    node.connect(context.destination);
    buses.set(name, node);
    return node;
  }

  return {
    async play(assetId, bus, gain) {
      if (!BUSES.has(bus) || !Number.isFinite(gain) || gain < 0 || gain > 1) {
        throw new RangeError('Invalid ZGIS audio bus or gain');
      }
      requireOutput();
      if (pending + voices.size >= MAX_VOICES) throw new Error('ZGIS audio voice limit reached');
      pending += 1;
      try {
        const bytes = await readChunk(assetId, { kind: 4, maxDecodedBytes: MAX_WAVE_BYTES });
        requireOutput();
        const buffer = decodeWave(context, bytes);
        const source = context.createBufferSource();
        const volume = context.createGain();
        source.buffer = buffer;
        volume.gain.value = gain;
        const release = () => {
          if (!voices.delete(stop)) return;
          source.disconnect();
          volume.disconnect();
        };
        const stop = () => {
          if (!voices.has(stop)) return;
          try { source.stop(); } finally { release(); }
        };
        voices.add(stop);
        try {
          source.connect(volume);
          volume.connect(getBus(bus));
          source.addEventListener('ended', release, { once: true });
          source.start();
        } catch (error) {
          release();
          throw error;
        }
        return Object.freeze({ stop });
      } finally {
        pending -= 1;
      }
    },
    close() {
      closed = true;
      for (const stop of voices) stop();
      for (const bus of buses.values()) bus.disconnect();
      buses.clear();
    },
  };
}
