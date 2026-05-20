import { GENE_KEYS, GENES } from './GeneDefs.js';

/* ─── Constants ────────────────────────────────────────────────── */
export const BREEDING_THRESHOLD     = 0.35;   // > → infertile cross
export const INCOMPAT_HARD_CUTOFF   = 0.50;   // mate finder ignores beyond this
export const SPLIT_THRESHOLD        = 0.22;   // member-to-parent-centroid distance to qualify as deviant
export const CLUSTER_RADIUS         = 0.12;   // intra-cluster max gene distance to recruit
export const MIN_FOUNDERS           = 8;      // critical mass for declaring new species
export const MERGE_THRESHOLD        = 0.10;   // centroid distance for auto-merge (hysteresis under SPLIT)
export const SPECIATION_INTERVAL_S  = 25;     // sim seconds between cluster passes
export const CENTROID_INTERVAL_S    = 5;
export const COHESION_FACTOR        = 1.2;    // centroidDist must exceed avgSpread × this to qualify as split
export const SPLIT_RECURSION_DEPTH  = 3;      // max hierarchical-K-means depth per speciation pass (2^d leaves)

const GREEK = ['α', 'β', 'γ', 'δ', 'ε', 'ζ', 'η', 'θ', 'ι', 'κ', 'λ', 'μ'];

/* ─── Helpers ──────────────────────────────────────────────────── */
export function fertilityFromDistance(d, T = BREEDING_THRESHOLD) {
  if (d <= 0.6 * T) return 1;
  if (d >= T)       return 0;
  const x = (d - 0.6 * T) / (0.4 * T);
  return 1 - x * x * (3 - 2 * x);          // smoothstep
}

function genomeDistance(genesA, genesB) {
  let sum = 0;
  for (const k of GENE_KEYS) {
    const def = GENES[k];
    const range = def.max - def.min;
    const da = (genesA[k] - def.min) / range;
    const db = (genesB[k] - def.min) / range;
    const d = da - db;
    sum += d * d;
  }
  return Math.sqrt(sum / GENE_KEYS.length);
}

/** Frozen "ancestral" centroid for a species config, taken as the midpoint
 *  of each gene's geneInit range (the species' textbook phenotype at sim start).
 *  Used by the anagenesis detector to flag a population that has drifted away
 *  from its founding phenotype as a whole new species. */
function baselineFromConfig(cfg) {
  const c = Object.create(null);
  const init = cfg?.geneInit ?? {};
  for (const k of GENE_KEYS) {
    const def = GENES[k];
    const r = init[k];
    if (Array.isArray(r) && r.length === 2) {
      c[k] = (r[0] + r[1]) * 0.5;
    } else if (Array.isArray(def?.init) && def.init.length === 2) {
      c[k] = (def.init[0] + def.init[1]) * 0.5;
    } else {
      c[k] = (def.min + def.max) * 0.5;
    }
  }
  return c;
}

function meanGenes(animals) {
  const c = Object.create(null);
  for (const k of GENE_KEYS) c[k] = 0;
  for (const a of animals) {
    for (const k of GENE_KEYS) c[k] += a.genome.genes[k];
  }
  for (const k of GENE_KEYS) c[k] /= animals.length;
  return c;
}

/** Hue-shift hex color by `deg` degrees while preserving saturation/lightness. */
function shiftColor(hex, deg) {
  const r = ((hex >> 16) & 0xff) / 255;
  const g = ((hex >> 8)  & 0xff) / 255;
  const b = ( hex        & 0xff) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h, s, l = (max + min) / 2;
  if (max === min) { h = s = 0; }
  else {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }
  h = (h + deg / 360 + 1) % 1;
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1/6) return p + (q - p) * 6 * t;
    if (t < 1/2) return q;
    if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const nr = Math.round(hue2rgb(p, q, h + 1/3) * 255);
  const ng = Math.round(hue2rgb(p, q, h) * 255);
  const nb = Math.round(hue2rgb(p, q, h - 1/3) * 255);
  return (nr << 16) | (ng << 8) | nb;
}

/* ─── Registry ─────────────────────────────────────────────────── */
export class SpeciesRegistry {
  /**
   * `overrides` (optional): per-run knobs that supersede the module defaults.
   * Useful for "Cambrian Mode" (lower thresholds → faster speciation).
   *   { splitThreshold, clusterRadius, minFounders, speciationIntervalS, mergeThreshold }
   */
  constructor(overrides = {}) {
    this.species = new Map();      // id → entry
    this.version = 0;              // increments on any add/remove (UI uses this to rebuild)
    this._centroidTimer    = 0;
    this._speciationTimer  = 0;
    this._suffixCounters   = new Map();   // base name → next greek index
    this._listeners        = { speciation: [], extinction: [], merge: [] };
    this._simTime          = 0;
    // Per-instance tunables (default to module constants)
    this.splitThreshold        = overrides.splitThreshold        ?? SPLIT_THRESHOLD;
    this.clusterRadius         = overrides.clusterRadius         ?? CLUSTER_RADIUS;
    this.minFounders           = overrides.minFounders           ?? MIN_FOUNDERS;
    this.mergeThreshold        = overrides.mergeThreshold        ?? MERGE_THRESHOLD;
    this.speciationIntervalS   = overrides.speciationIntervalS   ?? SPECIATION_INTERVAL_S;
    this.cohesionFactor        = overrides.cohesionFactor        ?? COHESION_FACTOR;
    this.splitRecursionDepth   = overrides.splitRecursionDepth   ?? SPLIT_RECURSION_DEPTH;
  }

  on(event, fn)   { (this._listeners[event] ??= []).push(fn); }
  _emit(event, d) { for (const fn of this._listeners[event] ?? []) fn(d); }

  initFromConfigs(configs) {
    for (const cfg of configs) {
      if (this.species.has(cfg.name)) continue;
      this.species.set(cfg.name, {
        id:                cfg.name,
        name:              cfg.name,
        icon:              cfg.icon,
        color:             cfg.color,
        parentSpeciesId:   null,
        rootSpeciesId:     cfg.name,
        founderTick:       0,
        count:             0,
        alive:             true,
        centroid:          null,
        baselineCentroid:  baselineFromConfig(cfg),   // frozen reference for anagenesis detection
      });
    }
    this.version++;
  }

  register(animal) {
    const sid = animal.speciesId ?? animal.species;
    let entry = this.species.get(sid);
    if (!entry) {
      entry = {
        id:                sid,
        name:              sid,
        icon:              animal.config?.icon ?? '❓',
        color:             animal.config?.color ?? 0xffffff,
        parentSpeciesId:   animal.parentSpeciesId ?? null,
        rootSpeciesId:     sid,
        founderTick:       0,
        count:             0,
        alive:             true,
        centroid:          null,
        baselineCentroid:  animal.config ? baselineFromConfig(animal.config) : null,
      };
      this.species.set(sid, entry);
      this.version++;
    }
    entry.count++;
    entry.alive = true;
  }

  unregister(animal) {
    const sid = animal.speciesId ?? animal.species;
    const entry = this.species.get(sid);
    if (!entry) return;
    entry.count = Math.max(0, entry.count - 1);
    if (entry.count === 0 && entry.alive) {
      entry.alive = false;
      this.version++;
      // Only emit extinction for derived species (base species can re-spawn from logic)
      if (entry.parentSpeciesId) this._emit('extinction', { species: entry });
    }
  }

  tick(dt, animals, simTime) {
    this._simTime = simTime;
    this._centroidTimer   += dt;
    this._speciationTimer += dt;
    if (this._centroidTimer >= CENTROID_INTERVAL_S) {
      this._centroidTimer = 0;
      this._recomputeCentroids(animals);
    }
    if (this._speciationTimer >= this.speciationIntervalS) {
      this._speciationTimer = 0;
      this._speciateAndMerge(animals);
    }
  }

  _recomputeCentroids(animals) {
    const acc = new Map();
    for (const a of animals) {
      if (a.isDead || !a.genome) continue;
      const sid = a.speciesId ?? a.species;
      let bucket = acc.get(sid);
      if (!bucket) {
        bucket = { sums: Object.create(null), n: 0 };
        for (const k of GENE_KEYS) bucket.sums[k] = 0;
        acc.set(sid, bucket);
      }
      const g = a.genome.genes;
      for (const k of GENE_KEYS) bucket.sums[k] += g[k];
      bucket.n++;
    }
    for (const [sid, bucket] of acc) {
      const entry = this.species.get(sid);
      if (!entry || bucket.n === 0) continue;
      const c = Object.create(null);
      for (const k of GENE_KEYS) c[k] = bucket.sums[k] / bucket.n;
      entry.centroid = c;
    }
  }

  /* ─── Speciation pass — hierarchical K-means-2 + anagenesis ─── */
  /**
   * Unified speciation algorithm that handles three regimes:
   *  - "tight evolved cluster" (e.g. 30 Wolves that drifted into a sub-niche)  → cladogenesis
   *  - "diffuse primordial soup" (e.g. 700 Primordial, wide initial variance)  → recursive cladogenesis
   *  - "whole lineage drifted as a unit" (e.g. all Wolves evolved into something else) → anagenesis
   *
   * Pass 1 — RECURSIVE CLADOGENESIS:
   *   For each species, run K-means-2 then divisive recursion on the resulting
   *   halves (up to splitRecursionDepth levels = 2^d leaves). Each split must
   *   pass three checks:
   *     (a) both halves ≥ minFounders members
   *     (b) centroidDist > splitThreshold (real divergence, normalised)
   *     (c) centroidDist > avgSpread × cohesionFactor (real structure, not arbitrary bisection)
   *   The smaller half of each split is declared the new species (parent keeps the larger).
   *
   * Pass 2 — ANAGENESIS:
   *   After cladogenesis, re-group by current speciesId. For each cohesive species,
   *   compare current centroid to its frozen baselineCentroid. If drift > splitThreshold
   *   and the population is tight (spread < drift × 0.55), declare the whole thing a
   *   new species — the original ceases to exist (alive=false).
   */
  _speciateAndMerge(animals) {
    // ── Pass 1: ECOLOGICAL partition by phenotype (diet × locomotion) ──
    // For species with wide gene ranges (e.g. Primordial), members spread across
    // multiple ecological niches at spawn time even when L2 gene-space clustering
    // finds no clean bimodal split. This pass detects natural niche differentiation
    // and partitions the founders accordingly — biologically motivated, K-independent.
    const bySid = new Map();
    for (const a of animals) {
      if (a.isDead) continue;
      const sid = a.speciesId ?? a.species;
      (bySid.get(sid) ?? bySid.set(sid, []).get(sid)).push(a);
    }
    for (const [sid, members] of bySid) {
      const entry = this.species.get(sid);
      if (!entry) continue;
      this._phenotypePartition(entry, members);
    }

    // ── Pass 2: recursive cladogenesis (K-means-2 divisive) ──
    // Re-group after phenotype partition reassignments, then look for further
    // gene-space structure within each cohesive species.
    const bySidPost1 = new Map();
    for (const a of animals) {
      if (a.isDead) continue;
      const sid = a.speciesId ?? a.species;
      (bySidPost1.get(sid) ?? bySidPost1.set(sid, []).get(sid)).push(a);
    }
    for (const [sid, members] of bySidPost1) {
      const entry = this.species.get(sid);
      if (!entry) continue;
      this._speciateRecursive(entry, members, 0);
    }

    // ── Pass 3: anagenesis (re-group again, check whole-lineage drift) ──
    const bySidPost2 = new Map();
    for (const a of animals) {
      if (a.isDead) continue;
      const sid = a.speciesId ?? a.species;
      (bySidPost2.get(sid) ?? bySidPost2.set(sid, []).get(sid)).push(a);
    }
    for (const [sid, members] of bySidPost2) {
      const entry = this.species.get(sid);
      if (!entry || !entry.alive) continue;
      if (members.length < this.minFounders) continue;
      if (!entry.baselineCentroid || !entry.centroid) continue;

      const drift = genomeDistance(entry.centroid, entry.baselineCentroid);
      const spread = this._meanDistanceFromCentroid(members, entry.centroid);
      if (drift > this.splitThreshold && spread < drift * 0.55) {
        this._declareSpecies(entry, members, entry.centroid, { anagenesis: true });
        entry.alive = false;     // whole lineage transformed; parent ceases to exist
      }
    }

    this._mergePass();
  }

  /**
   * Ecological niche partition: group members by phenotype tag (derivedDiet +
   * locomotion mode), declare any non-majority group with ≥ minFounders members
   * as a derived species.
   *
   * Self-limiting: after a successful split, each child species is phenotypically
   * homogeneous (all CARNIVORE/TERRESTRIAL, etc.) so this pass finds no further
   * structure on subsequent invocations. Re-runs only if mutation drifts a
   * sub-population across a phenotype boundary.
   */
  _phenotypePartition(parentEntry, members) {
    if (members.length < this.minFounders * 2) return false;

    const groups = new Map();   // tag → members[]
    for (const m of members) {
      if (!m.genome) continue;
      const diet = m.derivedDiet ?? 'OMNIVORE';
      const g    = m.genome.genes;
      let loco = 'TERRESTRIAL';
      if (g.flyingAbility > 0.45) loco = 'AERIAL';
      else if (g.swimmingAbility > g.walkingAbility + 0.2) loco = 'AQUATIC';
      const tag = `${diet}|${loco}`;
      (groups.get(tag) ?? groups.set(tag, []).get(tag)).push(m);
    }

    const viable = [...groups.entries()].filter(([, m]) => m.length >= this.minFounders);
    if (viable.length < 2) return false;

    // Keep the largest viable niche in the parent; split off each other niche
    viable.sort((a, b) => b[1].length - a[1].length);
    for (let i = 1; i < viable.length; i++) {
      const [, niche] = viable[i];
      const centroid = meanGenes(niche);
      this._declareSpecies(parentEntry, niche, centroid, { ecological: true });
    }
    return true;
  }

  /**
   * Recursive divisive K-means: try splitting `members` into two cohesive groups;
   * if successful, recurse on each half (up to splitRecursionDepth levels).
   * The smaller half each level becomes a new derived species; the larger half
   * remains assigned to `parentEntry` and is recursed-into using parentEntry too.
   */
  _speciateRecursive(parentEntry, members, depth) {
    if (depth >= this.splitRecursionDepth) return;
    if (members.length < this.minFounders * 2) return;

    const split = this._kmeans2(members);
    if (!split) return;
    const { centroidA, centroidB, groupA, groupB } = split;
    if (Math.min(groupA.length, groupB.length) < this.minFounders) return;

    const centroidDist = genomeDistance(centroidA, centroidB);
    if (centroidDist < this.splitThreshold) return;

    const spreadA = this._meanDistanceFromCentroid(groupA, centroidA);
    const spreadB = this._meanDistanceFromCentroid(groupB, centroidB);
    const avgSpread = (spreadA + spreadB) * 0.5;
    if (centroidDist < avgSpread * this.cohesionFactor) return;

    // Smaller half becomes the new (derived) species; larger stays with parent
    const aSmaller = groupA.length < groupB.length;
    const smaller         = aSmaller ? groupA : groupB;
    const smallerCentroid = aSmaller ? centroidA : centroidB;
    const larger          = aSmaller ? groupB : groupA;

    const newEntry = this._declareSpecies(parentEntry, smaller, smallerCentroid);

    // Recurse on BOTH halves: the new species may itself harbour further structure,
    // and the remaining parent half may too. This is what gives Primordial (high
    // variance) the chance to fan out into 2-4 distinct lineages on the first pass.
    if (newEntry) this._speciateRecursive(newEntry,    smaller, depth + 1);
    this._speciateRecursive(parentEntry, larger,  depth + 1);
  }

  /**
   * K-means with K=2 + k-means++ initialisation (two farthest members as seeds).
   * Returns null if degenerate (one group empty). Converges in ≤12 iterations.
   * Cost: O(iterations × members × 2 × geneCount) ≈ ~5ms for 500 members × 40 genes.
   */
  _kmeans2(members) {
    if (members.length < 2) return null;
    // k-means++ init: pick first arbitrary, then the one farthest from it
    const m0 = members[0];
    let seedA = m0;
    let maxD = -1;
    for (const m of members) {
      const d = genomeDistance(m0.genome.genes, m.genome.genes);
      if (d > maxD) { maxD = d; seedA = m; }
    }
    let seedB = members[0];
    maxD = -1;
    for (const m of members) {
      const d = genomeDistance(seedA.genome.genes, m.genome.genes);
      if (d > maxD) { maxD = d; seedB = m; }
    }
    if (seedA === seedB) return null;

    let centroidA = { ...seedA.genome.genes };
    let centroidB = { ...seedB.genome.genes };
    let groupA = [], groupB = [];

    for (let iter = 0; iter < 12; iter++) {
      groupA = [];
      groupB = [];
      for (const m of members) {
        const dA = genomeDistance(m.genome.genes, centroidA);
        const dB = genomeDistance(m.genome.genes, centroidB);
        (dA <= dB ? groupA : groupB).push(m);
      }
      if (groupA.length === 0 || groupB.length === 0) return null;
      const newA = meanGenes(groupA);
      const newB = meanGenes(groupB);
      const shift = Math.max(
        genomeDistance(centroidA, newA),
        genomeDistance(centroidB, newB),
      );
      centroidA = newA;
      centroidB = newB;
      if (shift < 0.005) break;
    }
    return { centroidA, centroidB, groupA, groupB };
  }

  /** Mean genome-distance of members from a given centroid. */
  _meanDistanceFromCentroid(members, centroid) {
    if (members.length === 0) return 0;
    let s = 0;
    for (const m of members) s += genomeDistance(m.genome.genes, centroid);
    return s / members.length;
  }

  _declareSpecies(parent, founders, centroid, opts = {}) {
    const base = parent.rootSpeciesId ?? parent.id;
    const idx  = this._suffixCounters.get(base) ?? 0;
    this._suffixCounters.set(base, idx + 1);
    const suffix = GREEK[idx] ?? (idx + 1).toString();
    const id   = `${parent.id}-${suffix}`;
    const hue  = (idx % 2 === 0 ? 1 : -1) * (30 + idx * 12);
    const newColor = shiftColor(parent.color, hue);

    const newEntry = {
      id,
      name:              id,
      icon:              parent.icon,
      color:             newColor,
      parentSpeciesId:   parent.id,
      rootSpeciesId:     base,
      founderTick:       this._simTime,
      count:             0,    // populated by reassigning below
      alive:             true,
      centroid,
      // Anagenesis carries the parent's baseline forward (so subsequent splits
      // still know the original phenotype). Cladogenesis/ecological freeze the
      // founders' current centroid as the new species' baseline.
      baselineCentroid:  opts.anagenesis
                           ? (parent.baselineCentroid ?? { ...centroid })
                           : { ...centroid },
      origin:            opts.anagenesis  ? 'anagenesis'
                       :  opts.ecological ? 'ecological'
                       :                    'cladogenesis',
    };
    this.species.set(id, newEntry);

    // Reassign founders' speciesId + bump counts
    for (const a of founders) {
      const oldSid = a.speciesId ?? a.species;
      const oldEntry = this.species.get(oldSid);
      if (oldEntry) oldEntry.count = Math.max(0, oldEntry.count - 1);
      a.parentSpeciesId = parent.id;
      a.speciesId       = id;
      newEntry.count++;
    }

    this.version++;
    this._emit('speciation', {
      species: newEntry, parent, founders: founders.length,
      origin: newEntry.origin,
    });
    return newEntry;
  }

  _mergePass() {
    const living = this.living().filter(s => s.parentSpeciesId);   // only derived species can merge back
    for (let i = 0; i < living.length; i++) {
      for (let j = i + 1; j < living.length; j++) {
        const a = living[i], b = living[j];
        if (!a.alive || !b.alive) continue;
        if (a.rootSpeciesId !== b.rootSpeciesId) continue;
        if (!a.centroid || !b.centroid) continue;
        // Ecological species partition by NICHE (diet/locomotion), not L2 gene distance.
        // Their gene-space centroids can be near-identical (only diet/loco genes differ)
        // yet they occupy distinct niches by definition — never merge them.
        if (a.origin === 'ecological' || b.origin === 'ecological') continue;
        const d = genomeDistance(a.centroid, b.centroid);
        if (d >= this.mergeThreshold) continue;
        // Merge younger (higher founderTick) into older
        const [older, younger] = a.founderTick <= b.founderTick ? [a, b] : [b, a];
        this._emit('merge', { into: older, from: younger });
        // (We don't reassign animals here — they'll naturally migrate at the next speciation pass
        // if still divergent. Just mark younger as extinct to avoid duplication.)
        younger.alive = false;
        younger.count = 0;
        this.version++;
      }
    }
  }

  /* ─── Diversity metrics ───────────────────────────────────── */
  shannonIndex() {
    const living = this.living();
    if (living.length === 0) return 0;
    const total = living.reduce((s, e) => s + e.count, 0);
    if (total === 0) return 0;
    let H = 0;
    for (const e of living) {
      const p = e.count / total;
      if (p > 0) H -= p * Math.log(p);
    }
    return H;
  }

  /** Phylogeny tree rooted by base species. Returns nested {entry, children[]} */
  phylogeny() {
    const all = this.all();
    const byParent = new Map();
    for (const s of all) {
      const key = s.parentSpeciesId ?? '__root__';
      if (!byParent.has(key)) byParent.set(key, []);
      byParent.get(key).push(s);
    }
    const build = (entry) => ({
      entry,
      children: (byParent.get(entry.id) ?? []).map(build),
    });
    return (byParent.get('__root__') ?? []).map(build);
  }

  get(id)     { return this.species.get(id); }
  all()       { return [...this.species.values()]; }
  living()    { return this.all().filter(s => s.alive && s.count > 0); }
}
