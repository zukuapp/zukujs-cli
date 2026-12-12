const MAX_FILES = 8;
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_READ_BYTES = 512 * 1024;
const MAX_PENDING_BYTES = 2 * MAX_READ_BYTES;
const MIME_FILTER = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/(?:\*|[a-z0-9][a-z0-9!#$&^_.+-]{0,63})$/;
const EXTENSION_FILTER = /^\.[a-z0-9]{1,12}$/;

function fileError(code, message) {
  return Object.assign(new Error(message), { code });
}

export function openWebFiles(pickFile) {
  const files = new Map();
  let closed = false;
  let choosing = false;
  let pendingBytes = 0;

  function requireOpen() {
    if (closed) throw fileError('FileUnavailable', 'Web game file access is closed');
  }

  return {
    async pick(filter = []) {
      requireOpen();
      if (!Array.isArray(filter) || filter.length > 12 || !filter.every(
        entry => typeof entry === 'string' && (MIME_FILTER.test(entry) || EXTENSION_FILTER.test(entry)))) {
        throw new TypeError('Invalid web game file filter');
      }
      if (choosing || files.size >= MAX_FILES) throw fileError('ResourceLimit', 'Web game file selection limit reached');
      choosing = true;
      try {
        let selected;
        try { selected = await pickFile(Object.freeze([...filter])); }
        catch (error) {
          if (error?.name !== 'AbortError') throw error;
          selected = null;
        }
        requireOpen();
        if (selected === null) throw fileError('Cancelled', 'File selection cancelled');
        if (!(selected instanceof File) || selected.size > MAX_FILE_BYTES) {
          throw fileError('FileUnavailable', 'The selected file exceeds the supported size or type');
        }
        const ref = Object.freeze(Object.create(null));
        files.set(ref, selected);
        return ref;
      } finally {
        choosing = false;
      }
    },
    async read(ref, offset, length) {
      requireOpen();
      const file = files.get(ref);
      if (!file) throw fileError('FileUnavailable', 'Unknown web game file reference');
      if (!Number.isSafeInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0
        || length > MAX_READ_BYTES || offset > file.size || length > file.size - offset) {
        throw new RangeError('Invalid web game file range');
      }
      if (length === 0) return new Uint8Array();
      if (pendingBytes + length > MAX_PENDING_BYTES) {
        throw fileError('ResourceLimit', 'Web game file read limit reached');
      }
      pendingBytes += length;
      try {
        const bytes = await file.slice(offset, offset + length).arrayBuffer();
        requireOpen();
        if (!files.has(ref)) throw fileError('FileUnavailable', 'Web game file reference was released');
        return new Uint8Array(bytes);
      } finally {
        pendingBytes -= length;
      }
    },
    release(ref) {
      files.delete(ref);
    },
    close() {
      closed = true;
      files.clear();
    },
  };
}
