/* Picture library storage: IndexedDB on the phone, an in-memory twin for tests. */
import { DEFAULT_CONFIG } from "../shared/sketch.js";

export class StorageFullError extends Error {
  constructor(cause) {
    super("Storage is full");
    this.name = "StorageFullError";
    this.cause = cause;
  }
}

const STORES = ["pictures", "settings"];
const isQuota = (err) => !!err && (err.name === "QuotaExceededError" || err.code === 22);

/** In-memory backend with the same contract as IndexedDB; `failOn` simulates a failing write. */
export function memoryBackend({ failOn = null } = {}) {
  let data = { pictures: new Map(), settings: new Map() };
  const clone = () => ({ pictures: new Map(data.pictures), settings: new Map(data.settings) });
  const backend = {
    async get(store, id) { return data[store].get(id); },
    async all(store) { return [...data[store].values()]; },
    async put(store, value) {
      if (failOn && failOn.store === store) {
        const err = new Error(failOn.error);
        err.name = failOn.error;
        throw err;
      }
      data[store].set(value.id, value);
    },
    async delete(store, id) { data[store].delete(id); },
    async tx(stores, fn) {
      const saved = clone();
      try {
        return await fn(backend);
      } catch (err) {
        data = saved;
        throw err;
      }
    },
  };
  return backend;
}

const promisify = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

/** IndexedDB backend. Writes inside tx() share one transaction, so they land together or not at all. */
export async function indexedDbBackend(dbName = "tracelens") {
  const open = indexedDB.open(dbName, 1);
  open.onupgradeneeded = () => {
    for (const store of STORES) {
      if (!open.result.objectStoreNames.contains(store)) open.result.createObjectStore(store, { keyPath: "id" });
    }
  };
  const db = await promisify(open);

  function scoped(transaction) {
    return {
      get: (store, id) => promisify(transaction.objectStore(store).get(id)),
      all: (store) => promisify(transaction.objectStore(store).getAll()),
      put: (store, value) => promisify(transaction.objectStore(store).put(value)),
      delete: (store, id) => promisify(transaction.objectStore(store).delete(id)),
    };
  }

  const single = (store, mode, fn) => {
    const transaction = db.transaction(store, mode);
    return fn(scoped(transaction));
  };

  return {
    get: (store, id) => single(store, "readonly", (s) => s.get(store, id)),
    all: (store) => single(store, "readonly", (s) => s.all(store)),
    put: (store, value) => single(store, "readwrite", (s) => s.put(store, value)),
    delete: (store, id) => single(store, "readwrite", (s) => s.delete(store, id)),
    tx(stores, fn) {
      const transaction = db.transaction(stores, "readwrite");
      const done = new Promise((resolve, reject) => {
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error || new Error("Transaction aborted"));
      });
      // Requests must be issued synchronously inside the transaction, so fn gets scoped helpers.
      const result = fn(scoped(transaction)).catch((err) => {
        try { transaction.abort(); } catch (_) { /* already finished */ }
        throw err;
      });
      return Promise.all([result, done]).then(([value]) => value);
    },
  };
}

const newSettings = (id) => ({
  id,
  studio: { ...DEFAULT_CONFIG },
  steps: { enabled: false, stages: null },
  trace: null,
});

const newId = () => (globalThis.crypto && crypto.randomUUID
  ? crypto.randomUUID()
  : Date.now().toString(36) + Math.random().toString(36).slice(2));

export function createLibrary(backend) {
  const guard = async (work) => {
    try {
      return await work();
    } catch (err) {
      throw isQuota(err) ? new StorageFullError(err) : err;
    }
  };

  async function updateSettings(id, patch) {
    return guard(async () => {
      const current = (await backend.get("settings", id)) || newSettings(id);
      await backend.put("settings", { ...current, ...patch });
    });
  }

  return {
    async addPicture({ name, original, thumb }) {
      const id = newId();
      await guard(() => backend.tx(STORES, async (s) => {
        await Promise.all([
          s.put("pictures", { id, name, addedAt: Date.now(), original, thumb }),
          s.put("settings", newSettings(id)),
        ]);
      }));
      return id;
    },
    async listPictures() {
      const all = await backend.all("pictures");
      return all
        .map(({ id, name, addedAt, thumb }) => ({ id, name, addedAt, thumb }))
        .sort((a, b) => b.addedAt - a.addedAt);
    },
    getPicture: (id) => backend.get("pictures", id),
    async deletePicture(id) {
      await backend.tx(STORES, async (s) => {
        await Promise.all([s.delete("pictures", id), s.delete("settings", id)]);
      });
    },
    async getSettings(id) {
      return (await backend.get("settings", id)) || newSettings(id);
    },
    saveStudio: (id, studio) => updateSettings(id, { studio: { ...studio } }),
    saveSteps: (id, steps) => updateSettings(id, { steps }),
    saveTrace: (id, trace) => updateSettings(id, { trace: { ...trace } }),
  };
}
