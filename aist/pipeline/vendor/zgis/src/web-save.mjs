const MAX_SAVE_BYTES = 1024 * 1024;
const validId = /^[A-Za-z0-9_.-]{1,128}$/;

export class SaveError extends Error {
  constructor(code) {
    super('ZGIS save failed (' + code + ')');
    Object.assign(this, { name: 'SaveError', code });
  }
}

function requireId(value) {
  if (typeof value !== 'string' || !validId.test(value)) throw new TypeError('Invalid save namespace');
}

function openDatabase(indexedDB) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('zgis-local-saves', 1);
    let rejected = false;
    request.onupgradeneeded = () => request.result.createObjectStore('slots');
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      rejected = true;
      reject(new SaveError('StorageBlocked'));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (rejected) db.close();
      else {
        db.onversionchange = () => db.close();
        resolve(db);
      }
    };
  });
}

export async function openWebSaves({ indexedDB = globalThis.indexedDB, gameId, playerPartition, schemaVersion }) {
  requireId(gameId);
  requireId(playerPartition);
  if (!Number.isSafeInteger(schemaVersion) || schemaVersion < 1) throw new TypeError('Invalid save schema');
  if (!indexedDB) throw new SaveError('FeatureUnavailable');
  const db = await openDatabase(indexedDB);

  function operate(slot, mode, action) {
    requireId(slot);
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('slots', mode);
      const store = transaction.objectStore('slots');
      const key = [gameId, playerPartition, slot];
      const request = store.get(key);
      let result;
      let failure;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(failure ?? transaction.error ?? new SaveError('StorageAborted'));
      request.onsuccess = () => {
        try {
          result = action(request.result, store, key);
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
    });
  }

  return {
    read(slot) {
      return operate(slot, 'readonly', (current) => current ?? null);
    },
    commit(slot, expectedRevision, bytes) {
      if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_SAVE_BYTES) {
        throw new SaveError('SaveTooLarge');
      }
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        throw new TypeError('Invalid expected revision');
      }
      const snapshot = new Uint8Array(bytes);
      return operate(slot, 'readwrite', (current, store, key) => {
        if ((current?.revision ?? 0) !== expectedRevision) throw new SaveError('Conflict');
        if (current && current.schemaVersion !== schemaVersion) throw new SaveError('MigrationRequired');
        const revision = expectedRevision + 1;
        if (!Number.isSafeInteger(revision)) throw new SaveError('RevisionExhausted');
        store.put({ schemaVersion, revision, bytes: snapshot }, key);
        return revision;
      });
    },
    close() {
      db.close();
    },
  };
}
