import { Storage, newId } from './Storage.js';

// Base species — imported once at first boot, then persisted in localStorage.
// After that, the user can edit them freely; localStorage is the source of truth.
import { RABBIT_CONFIG }  from '../ecosystem/species/Rabbit.js';
import { DEER_CONFIG }    from '../ecosystem/species/Deer.js';
import { WOLF_CONFIG }    from '../ecosystem/species/Wolf.js';
import { BEAR_CONFIG }    from '../ecosystem/species/Bear.js';
import { EAGLE_CONFIG }   from '../ecosystem/species/Eagle.js';
import { FISH_CONFIG }    from '../ecosystem/species/Fish.js';
import { DOLPHIN_CONFIG } from '../ecosystem/species/Dolphin.js';
import { SHARK_CONFIG }   from '../ecosystem/species/Shark.js';
import { PRIMORDIAL_CONFIG } from '../ecosystem/species/Primordial.js';

const KIND = 'creatures';

const BASE_CONFIGS = [
  RABBIT_CONFIG, DEER_CONFIG, WOLF_CONFIG, BEAR_CONFIG,
  EAGLE_CONFIG, FISH_CONFIG, DOLPHIN_CONFIG, SHARK_CONFIG,
  PRIMORDIAL_CONFIG,
];

/** Record shape: { id, name, icon, color, initialCount, preferredBiomes, geneInit, isBase, parentBaseId } */
function recordFromConfig(cfg, { isBase = false, parentBaseId = null } = {}) {
  return {
    id:              isBase ? `base_${cfg.name}` : newId('cre'),
    name:            cfg.name,
    icon:            cfg.icon,
    color:           cfg.color,
    initialCount:    cfg.initialCount ?? 0,
    preferredBiomes: [...(cfg.preferredBiomes ?? [])],
    flightAltitude: cfg.flightAltitude ?? 0,
    geneInit:        JSON.parse(JSON.stringify(cfg.geneInit ?? {})),
    isBase,
    parentBaseId,
    createdAt:       Date.now(),
  };
}

export const CreatureLibrary = {
  /**
   * Seed base species on first boot. On subsequent boots, reconcile each base
   * record against the current imported config: any `geneInit` keys present in
   * the current code but missing from the stored record get patched in
   * (so newly added genes auto-flow to existing seeds). Custom creatures and
   * user-edited values on existing keys are left untouched.
   */
  ensureSeeded() {
    const idx = Storage.readIndex(KIND);
    if (idx.length === 0) {
      const seeded = [];
      for (const cfg of BASE_CONFIGS) {
        const rec = recordFromConfig(cfg, { isBase: true });
        Storage.write(KIND, rec.id, rec);
        seeded.push({ id: rec.id, name: rec.name, isBase: true });
      }
      Storage.writeIndex(KIND, seeded);
      return;
    }
    // Soft migration:
    // 1. For each base config that doesn't yet exist in storage, seed it
    //    (handles new base species added after first boot, e.g. Primordial).
    // 2. For each existing base record, merge any newly-added `geneInit` keys
    //    from the current code (existing values untouched).
    const idxSet = new Set(idx.map(r => r.id));
    let idxDirty = false;
    for (const cfg of BASE_CONFIGS) {
      const baseId = `base_${cfg.name}`;
      const stored = Storage.read(KIND, baseId);
      if (!stored) {
        // Brand-new base species → seed it
        const rec = recordFromConfig(cfg, { isBase: true });
        Storage.write(KIND, rec.id, rec);
        if (!idxSet.has(rec.id)) {
          idx.push({ id: rec.id, name: rec.name, isBase: true });
          idxSet.add(rec.id);
          idxDirty = true;
        }
        continue;
      }
      // Existing: merge missing geneInit keys
      let dirty = false;
      const currentInit = cfg.geneInit ?? {};
      stored.geneInit ??= {};
      for (const [k, range] of Object.entries(currentInit)) {
        if (!(k in stored.geneInit)) {
          stored.geneInit[k] = [...range];
          dirty = true;
        }
      }
      if (dirty) Storage.write(KIND, baseId, stored);
    }
    if (idxDirty) Storage.writeIndex(KIND, idx);
  },

  /** Return all creature records (full data, not just index). */
  list() {
    return Storage.readIndex(KIND).map(meta => Storage.read(KIND, meta.id)).filter(Boolean);
  },

  get(id) { return Storage.read(KIND, id); },

  /** Persist a record. If `record.id` exists overwrite, otherwise create. */
  save(record) {
    if (!record.id) record.id = newId('cre');
    if (!record.createdAt) record.createdAt = Date.now();
    Storage.write(KIND, record.id, record);
    const idx = Storage.readIndex(KIND);
    const existing = idx.findIndex(r => r.id === record.id);
    const meta = { id: record.id, name: record.name, isBase: !!record.isBase };
    if (existing >= 0) idx[existing] = meta;
    else idx.push(meta);
    Storage.writeIndex(KIND, idx);
    return record;
  },

  /** Delete a creature (base species can be deleted too — explicit user action). */
  delete(id) {
    Storage.remove(KIND, id);
    const idx = Storage.readIndex(KIND).filter(r => r.id !== id);
    Storage.writeIndex(KIND, idx);
  },

  /** Reset base species back to their compiled defaults. Custom species untouched. */
  restoreBaseDefaults() {
    const customs = this.list().filter(r => !r.isBase);
    // Wipe everything and re-seed
    const allIds = Storage.readIndex(KIND).map(r => r.id);
    for (const id of allIds) Storage.remove(KIND, id);
    Storage.writeIndex(KIND, []);
    this.ensureSeeded();
    // Re-add customs
    for (const c of customs) this.save(c);
  },

  /** Convert a creature record back to the runtime config shape used by Animal/World. */
  toRuntimeConfig(record) {
    return {
      name:            record.name,
      icon:            record.icon,
      color:           record.color,
      initialCount:    record.initialCount,
      preferredBiomes: record.preferredBiomes,
      flightAltitude:  record.flightAltitude,
      geneInit:        record.geneInit,
    };
  },
};
