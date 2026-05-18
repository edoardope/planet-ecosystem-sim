import { Storage, newId } from './Storage.js';

const KIND = 'sims';

/** Record shape: { id, name, worldId, creatures: [{ creatureId, count }], createdAt } */
export const SimulationLibrary = {
  list() {
    return Storage.readIndex(KIND).map(meta => Storage.read(KIND, meta.id)).filter(Boolean);
  },

  get(id) { return Storage.read(KIND, id); },

  save(record) {
    if (!record.id) record.id = newId('sim');
    if (!record.createdAt) record.createdAt = Date.now();
    Storage.write(KIND, record.id, record);
    const idx = Storage.readIndex(KIND);
    const existing = idx.findIndex(r => r.id === record.id);
    const meta = { id: record.id, name: record.name, createdAt: record.createdAt };
    if (existing >= 0) idx[existing] = meta;
    else idx.push(meta);
    Storage.writeIndex(KIND, idx);
    return record;
  },

  delete(id) {
    Storage.remove(KIND, id);
    Storage.writeIndex(KIND, Storage.readIndex(KIND).filter(r => r.id !== id));
  },
};
