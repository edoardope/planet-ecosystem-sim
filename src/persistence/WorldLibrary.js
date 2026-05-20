import { Storage, newId } from './Storage.js';

const KIND = 'worlds';

/** Default world parameters — match the hardcoded values used historically. */
export const DEFAULT_WORLD_PARAMS = {
  seaLevel:      0.42,
  mountainBias:  0.0,
  climateBand:   0.5,
  axialTilt:     0.26,
  dayLengthSec:  90,
  yearMultiplier: 8,    // year length = day × this
  // World size as a multiplier of the baseline planet radius (625).
  // 0.5 = small fast-paced world; 1.0 = default; 2.0 = huge sandbox.
  // Affects: planet mesh, cell area (cells grow proportionally → fewer animals
  // per cell at larger sizes), perception/flee/mating distances (all scale with
  // PLANET_RADIUS), camera position, day-night sun distance.
  radiusMul:     1.0,
  // Terrain relief multiplier (cosmetic). 0 = perfectly smooth sphere,
  // 1 = default mountain/hill profile, 2.5 = dramatic alien peaks. Zero
  // impact on simulation (heights are visual only — sim math uses the
  // spherical baseline).
  reliefScale:   1.0,
};

/** Record shape: { id, name, seed, params, createdAt } */
export const WorldLibrary = {
  list() {
    return Storage.readIndex(KIND).map(meta => Storage.read(KIND, meta.id)).filter(Boolean);
  },

  get(id) { return Storage.read(KIND, id); },

  save(record) {
    if (!record.id) record.id = newId('wld');
    if (!record.createdAt) record.createdAt = Date.now();
    if (!record.params) record.params = { ...DEFAULT_WORLD_PARAMS };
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

  /** Build a fresh random-seed record without persisting. */
  newRandom(name = 'Untitled world') {
    return {
      id: null,
      name,
      seed: Math.floor(Math.random() * 0x7fffffff),
      params: { ...DEFAULT_WORLD_PARAMS },
      createdAt: Date.now(),
    };
  },
};
