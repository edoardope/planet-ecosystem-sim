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

/** Record shape: { id, name, icon, color, initialCount, preferredBiomes,
 *  geneInit, isBase, parentBaseId, userModified, configHash } */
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
    // Auto-resync support: hash of the .js config at seed time. If the file is
    // edited later, the hash differs and ensureSeeded() will re-pull the new
    // values — UNLESS the user explicitly edited via CreatureEditor (which sets
    // userModified=true, freezing the record from auto-updates).
    userModified:    false,
    configHash:      hashConfig(cfg),
  };
}

/** Compact hash of the fields we care about for auto-resync detection. */
function hashConfig(cfg) {
  // Deterministic JSON of just the gameplay-affecting fields. Hash via FNV-1a
  // (32-bit, plenty for 9 base species). Output is hex string for human readability.
  const payload = JSON.stringify({
    initialCount:    cfg.initialCount ?? 0,
    preferredBiomes: cfg.preferredBiomes ?? [],
    flightAltitude:  cfg.flightAltitude ?? 0,
    geneInit:        cfg.geneInit ?? {},
    color:           cfg.color,
    icon:            cfg.icon,
  });
  let h = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    h ^= payload.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(16);
}

export const CreatureLibrary = {
  /**
   * Seed + AUTO-RESYNC base species on every boot.
   *
   * Behaviour:
   *  1. First boot (empty index): write every base config as a fresh record.
   *  2. Brand-new base species (added in code after first boot): seed it.
   *  3. EXISTING base record where `userModified` is FALSE and the .js config
   *     has changed (hash mismatch): **fully re-pull** from the file. This is
   *     the key fix that prevents stale localStorage from blocking config-file
   *     tuning. Custom creatures and user-edited base records are NEVER touched.
   *  4. Existing base record with new `geneInit` keys added in code: backfill
   *     those keys even if userModified (additive only — preserves user values).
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
      return { seeded: BASE_CONFIGS.length, resynced: 0, patched: 0 };
    }

    const idxSet = new Set(idx.map(r => r.id));
    let idxDirty = false;
    let resynced = 0;
    let patched  = 0;
    const resyncedNames = [];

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
      // Auto-resync: if the file hash changed and the record is NOT user-modified,
      // overwrite it entirely with the fresh config. This is the main fix that lets
      // `.js` config tuning actually reach the running sim without manual wipes.
      const currentHash = hashConfig(cfg);
      if (!stored.userModified && stored.configHash !== currentHash) {
        const rec = recordFromConfig(cfg, { isBase: true });
        rec.id = stored.id;   // preserve id so sim builder references stay valid
        Storage.write(KIND, baseId, rec);
        resynced++;
        resyncedNames.push(cfg.name);
        continue;
      }
      // Additive geneInit backfill (safe even for userModified records — only
      // adds genes that didn't exist when the record was last saved).
      let dirty = false;
      const currentInit = cfg.geneInit ?? {};
      stored.geneInit ??= {};
      for (const [k, range] of Object.entries(currentInit)) {
        if (!(k in stored.geneInit)) {
          stored.geneInit[k] = [...range];
          dirty = true;
        }
      }
      if (dirty) {
        Storage.write(KIND, baseId, stored);
        patched++;
      }
    }
    if (idxDirty) Storage.writeIndex(KIND, idx);
    if (resynced > 0) {
      console.info(
        `[CreatureLibrary] auto-resynced ${resynced} base species from .js configs:`,
        resyncedNames.join(', '),
      );
    }
    return { seeded: 0, resynced, patched };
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
