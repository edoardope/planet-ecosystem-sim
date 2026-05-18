/**
 * Storage — thin localStorage wrapper with namespace + JSON serialization.
 *
 * All keys are prefixed `pes:v1:` so future schema bumps don't collide.
 * Records are stored as JSON; index keys list available record ids.
 */

const NAMESPACE = 'pes:v1';

function nsKey(...parts) {
  return [NAMESPACE, ...parts].join(':');
}

export const Storage = {
  /** Read a JSON record; returns null if missing or corrupt. */
  read(kind, id) {
    try {
      const raw = localStorage.getItem(nsKey(kind, id));
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },

  /** Write a JSON record. */
  write(kind, id, record) {
    localStorage.setItem(nsKey(kind, id), JSON.stringify(record));
  },

  /** Remove a record. */
  remove(kind, id) {
    localStorage.removeItem(nsKey(kind, id));
  },

  /** Read the index (list of record metadata) for a kind. */
  readIndex(kind) {
    try {
      const raw = localStorage.getItem(nsKey(kind, 'index'));
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  },

  /** Write the index. */
  writeIndex(kind, list) {
    localStorage.setItem(nsKey(kind, 'index'), JSON.stringify(list));
  },

  /** Nuke everything in our namespace (debug helper). */
  clearAll() {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(NAMESPACE + ':')) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  },
};

/** Generate a short unique id (timestamp-based, not cryptographic). */
export function newId(prefix = '') {
  const t = Date.now().toString(36);
  const r = Math.floor(Math.random() * 0x10000).toString(36).padStart(3, '0');
  return prefix ? `${prefix}_${t}${r}` : `${t}${r}`;
}
