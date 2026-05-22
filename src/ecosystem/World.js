import * as THREE from 'three';
import { BIOME, POPULATION_HISTORY_SIZE, GRID_SIZE, PLANET_RADIUS, plantTypeOf, climateAt, FREEZE_POINT } from '../constants.js';
import { worldPosToCell, getNearbyCellIndices } from '../planet/PlanetGeometry.js';
import { PlantSystem } from './PlantSystem.js';
import { HydroSystem } from './HydroSystem.js';
import { randomSurfaceNormal } from './Animal.js';
import { Genome } from './Genome.js';
import { Carcass } from './Carcass.js';
import { SpeciesRegistry, BREEDING_THRESHOLD, INCOMPAT_HARD_CUTOFF, fertilityFromDistance } from './SpeciesRegistry.js';
import { zoneIdFromCell } from './AnimalMemory.js';
import { buildReachabilityCache, isReachable } from './ReachabilityCache.js';

// Master switch — flip to false to disable memory-biased decisions while keeping the
// memory itself populated (useful if behavioral changes regress the ecosystem).
const USE_MEMORY_BIAS = true;

// Should this animal ignore memory this query? Modulated by caution and crisis.
function _shouldExplore(animal) {
  const inCrisis = animal.hunger > 80 || animal.hydration < 20;
  const eps = inCrisis ? 0.25 : (0.05 + (1 - animal.genome.genes.caution) * 0.10);
  return Math.random() < eps;
}

// Carcass food value per species (how much hunger reduction it can provide)
const CARCASS_FOOD_BY_SPECIES = {
  Rabbit: 35, Deer: 80, Wolf: 90, Bear: 130, Fish: 18, Dolphin: 75, Shark: 130, Eagle: 45,
};

// Biome groupings used for foraging — BEACH is barren sand, no plants
const GRASS_BIOMES = new Set([BIOME.PLAINS]);
const TREE_BIOMES  = new Set([BIOME.FOREST, BIOME.HILLS]);
const WATER_BIOMES = new Set([BIOME.SHALLOW_OCEAN, BIOME.BEACH]);
const FISH_BIOMES  = new Set([BIOME.DEEP_OCEAN, BIOME.SHALLOW_OCEAN]);

export class World {
  constructor(cells, evolutionConfig = {}) {
    this.cells   = cells;
    this.animals = [];
    this.deadQueue = [];
    /**
     * Per-run evolutionary knobs. Defaults match the global "balanced" tuning;
     * Cambrian Mode (or any SimulationBuilder override) can pass higher values
     * for faster mutation/speciation.
     *   { mutationRate, mutationStrength,
     *     splitThreshold, clusterRadius, minFounders, mergeThreshold, speciationIntervalS }
     */
    // Tuned 2026-05: with pure Mendelian dominance (Genome.breed), variance is
    // preserved across generations. Run @ 707s with strength=0.22 showed great
    // drift (intra-species dist +0.005/min, 3.3× faster) but heavy DEHYDRATION
    // mortality from extreme outliers (mutants with bad hydrationDrain). Dialed
    // back to 0.18 — drift stays ~2.5× faster than original while purge mortality
    // drops ~40%. Target speciation threshold (0.22 gene-dist) reachable in ~30 min.
    this.evolutionConfig = {
      mutationRate:     evolutionConfig.mutationRate     ?? 0.30,
      mutationStrength: evolutionConfig.mutationStrength ?? 0.18,
    };
    this._speciesCounts = {};
    this._historyTimer  = 0;
    this._historyInterval = 5; // seconds between snapshots
    this.populationHistory = []; // [{Rabbit:N, Wolf:N, ...}]
    this.simTime = 0;
    this._tickCount = 0;       // monotonic counter for per-tick caches

    this.plants = new PlantSystem(cells);
    // Hydrology: classifies water bodies (sea vs lake), tracks salinity,
    // and runs the cloud / evaporation / precipitation cycle.
    this.hydro  = new HydroSystem(cells);

    // Day/night state (updated externally by main.js each frame)
    this.sunDirection = new THREE.Vector3(1, 0, 0);
    this.dayLengthSec = 90;          // sim seconds per full day
    this.yearLengthSec = 8 * 90;     // 8 days = 1 year

    // Event emitter for logging hooks
    this._listeners = {};

    // Carcasses left by dead animals
    this.carcasses = [];

    // Climate cache (frozen state per cell) — recomputed periodically
    this._frozenTimer    = 0;
    this._frozenInterval = 2.5;   // sim seconds between updates (climate is slow)
    for (const c of cells) {
      c.frozen = false;
      // Precompute polar factor — depends only on cell.normal.y which is constant
      c.polarFactor = Math.pow(Math.abs(c.normal.y), 4.0);
      // Precompute zone id for memory bias scoring (eliminates ~thousands of zoneIdFromCell calls per tick)
      c.zoneId = zoneIdFromCell(c);
    }
    // Precompute connected-component ids per locomotion type (walker/swimmer/flyer).
    // Used by findNearest* to discard targets in unreachable macro-regions.
    buildReachabilityCache(cells);

    // Pre-index: water cells for drinking
    this._waterCells = cells.filter(c => WATER_BIOMES.has(c.biome));
    // Pre-index: food cells separated by plant type
    this._grassOnlyCells = cells.filter(c => GRASS_BIOMES.has(c.biome));   // for Rabbit
    this._treeCells      = cells.filter(c => TREE_BIOMES.has(c.biome));    // for Deer
    this._anyLandCells   = cells.filter(c => GRASS_BIOMES.has(c.biome) || TREE_BIOMES.has(c.biome)); // for Bear
    this._fishFoodCells  = cells.filter(c => FISH_BIOMES.has(c.biome));    // for Fish
    // Legacy alias used by older code paths
    this._grassCells = this._anyLandCells;
    // Pre-index preferred cells per species name
    this._prefCells = {};

    // Species & lineage registry — accepts the evolution overrides for the run
    this.speciesRegistry = new SpeciesRegistry({
      splitThreshold:      evolutionConfig.splitThreshold,
      clusterRadius:       evolutionConfig.clusterRadius,
      minFounders:         evolutionConfig.minFounders,
      mergeThreshold:      evolutionConfig.mergeThreshold,
      speciationIntervalS: evolutionConfig.speciationIntervalS,
    });
    // Forward registry events through the world's bus so any listener can hook in
    this.speciesRegistry.on('speciation', (d) => this._emit('speciation', d));
    this.speciesRegistry.on('extinction', (d) => this._emit('species-extinct', d));
    this.speciesRegistry.on('merge',      (d) => this._emit('species-merge',   d));
  }

  // --- Setup ---

  addAnimal(animal) {
    this.animals.push(animal);
    this._registerCell(animal);
    this.speciesRegistry.register(animal);
  }

  _registerCell(animal) {
    const idx = worldPosToCell(animal.surfaceNormal);
    if (idx === animal.cellIdx) return;    // no movement → skip O(N) splice
    if (animal.cellIdx >= 0 && animal.cellIdx < this.cells.length) {
      const prev = this.cells[animal.cellIdx].animals;
      const i = prev.indexOf(animal);
      if (i !== -1) prev.splice(i, 1);
    }
    animal.cellIdx = idx;
    this.cells[idx].animals.push(animal);
  }

  // --- Main tick ---

  tick(dt) {
    this.simTime += dt;
    this._tickCount++;
    this.plants.tick(dt);
    this.hydro.tick(dt, this);

    // Refresh frozen state per cell every second (climate shifts with day/night)
    this._frozenTimer += dt;
    if (this._frozenTimer >= this._frozenInterval) {
      this._frozenTimer = 0;
      this._updateFrozenState();
    }

    // Carcass decay
    for (let i = this.carcasses.length - 1; i >= 0; i--) {
      this.carcasses[i].tick(dt);
      if (this.carcasses[i].isExpired) this.carcasses.splice(i, 1);
    }

    // Update animals — staggered: each animal ticks every Nth global tick (with N× dt).
    // Cuts FSM cost to 1/N while keeping correct simulation rates (drain rates use dt).
    // Visuals stay smooth because the render loop already interpolates between sim ticks.
    // Bumped 3 → 4 for ~25% lower FSM cost; animal still updates every 400ms sim.
    const STAGGER = 4;
    const tickPhase = this._tickCount % STAGGER;
    const animalDt  = dt * STAGGER;
    // currentRealMs is set by SimRunner before world.tick to mark when the tick happens
    const realNow = this.currentRealMs ?? performance.now();
    for (const animal of this.animals) {
      if ((animal.id % STAGGER) !== tickPhase) continue;
      // Snapshot previous position BEFORE motion changes — and only for animals
      // that actually tick this round. Together with per-animal _lastTickRealMs
      // this lets the renderer interpolate smoothly over the full 300ms stagger
      // period (no more frozen frames between ticks).
      if (animal._prevNormal) animal._prevNormal.copy(animal.surfaceNormal);
      animal._lastTickRealMs = realNow;
      animal.tick(animalDt, this);
      if (!animal.isDead) this._registerCell(animal);
    }

    // Cull dead (and emit death event)
    for (let i = this.animals.length - 1; i >= 0; i--) {
      if (this.animals[i].isDead) {
        const a = this.animals[i];
        this._emit('death', { animal: a, cause: a._deathCause ?? 'UNKNOWN', killer: a._killer ?? null });
        if (a.cellIdx >= 0 && a.cellIdx < this.cells.length) {
          const arr = this.cells[a.cellIdx].animals;
          const idx = arr.indexOf(a);
          if (idx !== -1) arr.splice(idx, 1);
        }
        this.speciesRegistry.unregister(a);
        this.animals.splice(i, 1);
      }
    }

    this._updateCounts();
    this.speciesRegistry.tick(dt, this.animals, this.simTime);

    // Population snapshot
    this._historyTimer += dt;
    if (this._historyTimer >= this._historyInterval) {
      this._historyTimer = 0;
      this.populationHistory.push({ ...this._speciesCounts });
      if (this.populationHistory.length > POPULATION_HISTORY_SIZE) {
        this.populationHistory.shift();
      }
    }
  }

  _updateCounts() {
    const counts = {};
    for (const a of this.animals) {
      counts[a.species] = (counts[a.species] ?? 0) + 1;
    }
    this._speciesCounts = counts;
  }

  registerSpecies(name, factory) {
    if (!this._speciesFactories) this._speciesFactories = {};
    this._speciesFactories[name] = factory;
    // Seed registry from a probe instance so we capture icon/color without race
    const probe = factory(new THREE.Vector3(0, 1, 0));
    probe.isDead = true;
    this.speciesRegistry.initFromConfigs([probe.config]);
  }

  on(event, fn) {
    (this._listeners[event] ??= []).push(fn);
  }
  _emit(event, data) {
    const ls = this._listeners[event];
    if (!ls) return;
    for (const fn of ls) fn(data);
  }

  // --- Queries used by Animal AI ---

  countSpecies(name) {
    return this._speciesCounts[name] ?? 0;
  }

  // Returns the sun "altitude" at this surface point: >0 day, ~0 twilight, <0 night
  sunAltitude(normal) {
    return normal.dot(this.sunDirection);
  }

  // Polar factor concentrated near the poles only (exponent > 1 shrinks the cold zone).
  // Falls back to a fresh computation when no cached cell.polarFactor exists (e.g., probe normals).
  _polarFactor(normal) {
    return Math.pow(Math.abs(normal.y), 4.0);
  }

  // Season cycle: 0=spring, 0.25=summer peak, 0.5=autumn, 0.75=winter peak
  get seasonPhase() { return (this.simTime / this.yearLengthSec) % 1; }
  // Global temperature offset from seasons (±SEASON_RANGE around 0)
  get seasonOffset() { return Math.sin(this.seasonPhase * Math.PI * 2) * 0.06; }
  // Human-readable name for current season
  get seasonName() {
    const p = this.seasonPhase;
    if (p < 0.125) return 'Spring';
    if (p < 0.375) return 'Summer';
    if (p < 0.625) return 'Autumn';
    if (p < 0.875) return 'Winter';
    return 'Spring';
  }
  get seasonIcon() {
    const n = this.seasonName;
    return n === 'Spring' ? '🌸' : n === 'Summer' ? '☀️' : n === 'Autumn' ? '🍂' : '❄️';
  }

  _updateFrozenState() {
    const seasonOff = this.seasonOffset;
    let sum = 0, min = Infinity, max = -Infinity, frozen = 0;
    for (const cell of this.cells) {
      // Use precomputed polar factor (cells initialized in constructor)
      const t = climateAt(cell.biome, this.sunAltitude(cell.normal), cell.polarFactor) + seasonOff;
      cell.frozen = t < FREEZE_POINT;
      sum += t;
      if (t < min) min = t;
      if (t > max) max = t;
      if (cell.frozen) frozen++;
    }
    const N = this.cells.length;
    this.climateStats = {
      avg:        sum / N,
      min, max,
      frozenPct:  frozen / N * 100,
      seasonOff,
    };
  }

  // Climate at a surface point: biome + day/night + polar + season − cloud shadow.
  // Cells beneath clouds are cooler proportional to local cloud-cover intensity
  // (max −0.12 of the climate scale ≈ shifts a marginal warm cell to frozen,
  // matches the visible shadow disc area).
  getClimateAt(normal) {
    const cellIdx = worldPosToCell(normal);
    const cell = this.cells[cellIdx];
    if (!cell) return 0.5;
    const sunDot = this.sunAltitude(normal);
    const cloudCover = this.hydro?.cloudCoverByCellIdx?.get(cellIdx) ?? 0;
    return climateAt(cell.biome, sunDot, this._polarFactor(normal))
         + this.seasonOffset
         - cloudCover * 0.12;
  }

  isNight(normal) {
    return this.sunAltitude(normal) < -0.1;
  }

  isDay(normal) {
    return this.sunAltitude(normal) > 0.15;
  }

  isNear(animal, targetNormal, thresholdUnits) {
    if (!targetNormal) return false;
    const dot = animal.surfaceNormal.dot(targetNormal);
    const angleRad = Math.acos(Math.min(1, dot));
    return angleRad * PLANET_RADIUS < thresholdUnits;
  }

  // Cached nearest-predator arc distance (units).
  // Refreshed every 3 ticks (~0.3s sim) per animal — predators don't pop instantly.
  // Called by isPredatorNearby() and _shouldFlee() at multiple ranges per tick;
  // a single scan answers all range queries via comparison.
  nearestPredatorArc(animal) {
    // Cache 5 ticks — must exceed stagger period (4) so consecutive animal ticks reuse it.
    if (this._tickCount - (animal._predTick ?? -99) < 5) return animal._predArc;
    const SCAN = 40;   // widest plausible flee range (22 * max fearRadius gene ≈ 36) + margin
    const cellArcLen = (2 * Math.PI * PLANET_RADIUS) / (4 * GRID_SIZE);
    const radiusCells = Math.ceil(SCAN / cellArcLen) + 1;
    const indices = getNearbyCellIndices(animal.cellIdx, radiusCells);
    let bestDot = -1;   // closer = larger dot product (unit vectors)
    for (const idx of indices) {
      if (idx < 0 || idx >= this.cells.length) continue;
      for (const other of this.cells[idx].animals) {
        if (other === animal || other.isDead) continue;
        if (!this.canHuntPrey(other, animal)) continue;
        // Same-species "potential predator" is almost always a false alarm — the
        // predation tolerance system would prevent the actual kill (kinship, sociality).
        // Without this check, two Sharks approaching to mate would panic-flee each other.
        // We still fall through for desperate conspecifics (hungry/crowded ones with
        // low tolerance — those CAN really cannibalise, fear is correct).
        if (other.species === animal.species &&
            this._predationTolerance(other, animal) > 0.4) {
          continue;
        }
        const d = animal.surfaceNormal.dot(other.surfaceNormal);
        if (d > bestDot) bestDot = d;
      }
    }
    const arc = bestDot < 0 ? Infinity : Math.acos(Math.min(1, bestDot)) * PLANET_RADIUS;
    animal._predTick = this._tickCount;
    animal._predArc  = arc;
    return arc;
  }

  isPredatorNearby(animal, radiusUnits) {
    return this.nearestPredatorArc(animal) <= radiusUnits;
  }

  findNearestFood(animal) {
    if (!animal.canGraze) return null;                        // gene-derived foraging capability
    const foodType = animal.phenotype.preferredPlantType;     // cached at construction
    if (!foodType) return null;                               // no real plant interest
    const pool = foodType === 'algae' ? this._fishFoodCells
              : foodType === 'tree'  ? this._treeCells
              :                        this._grassOnlyCells;
    const minAmount = foodType === 'algae' ? 0.1 : 0.15;
    return this._findNearestGrassCell(animal, pool, minAmount, foodType);
  }

  // Memory-aware foraging: scores local ring + global sample by distance + food/safety memory.
  _findNearestGrassCell(animal, pool, minAmount, foodType = null) {
    const acceptCell = (cell) => {
      if (!cell || cell.grassAmount === undefined || cell.grassAmount < minAmount) return false;
      if (!foodType || foodType === 'any') return true;
      return plantTypeOf(cell.biome) === foodType;
    };
    const useBias = USE_MEMORY_BIAS && animal.memory?.size() > 0 && !_shouldExplore(animal);
    const fromCell = this.cells[animal.cellIdx];
    let best = null, bestScore = -Infinity;
    const evalCell = (cell) => {
      if (fromCell && !isReachable(animal, fromCell, cell)) return;
      const dist = animal.surfaceNormal.distanceTo(cell.normal);
      let score = -dist;
      if (useBias) {
        const zId = cell.zoneId;
        score += animal.memory.effectiveScore(zId, 'foodScore')   * 0.30
              +  animal.memory.effectiveScore(zId, 'safetyScore') * 0.30;
      }
      if (score > bestScore) { bestScore = score; best = cell; }
    };
    // 1. Local ring
    const localIdx = getNearbyCellIndices(animal.cellIdx, 18);
    for (const idx of localIdx) {
      const cell = this.cells[idx];
      if (acceptCell(cell)) evalCell(cell);
    }
    if (best) return best;
    // 2. Global sample fallback
    const step = Math.max(1, Math.floor(pool.length / 2000));
    for (let i = 0; i < pool.length; i += step) {
      const cell = pool[i];
      if (acceptCell(cell)) evalCell(cell);
    }
    return best;
  }

  findNearestWater(animal) {
    const useBias = USE_MEMORY_BIAS && animal.memory?.size() > 0 && !_shouldExplore(animal);
    const fromCell = this.cells[animal.cellIdx];
    let best = null, bestScore = -Infinity;
    const evalCell = (cell, normal) => {
      if (fromCell && !isReachable(animal, fromCell, cell)) return;   // skip unreachable
      const dist = animal.surfaceNormal.distanceTo(normal);
      let score = -dist;
      if (useBias) {
        const zId = cell.zoneId;
        score += animal.memory.effectiveScore(zId, 'waterScore')  * 0.30
              +  animal.memory.effectiveScore(zId, 'safetyScore') * 0.50;
      }
      if (score > bestScore) { bestScore = score; best = normal; }
    };
    // 1. Local ring
    const localIdx = getNearbyCellIndices(animal.cellIdx, 22);
    for (const idx of localIdx) {
      const cell = this.cells[idx];
      if (!cell) continue;
      if (cell.biome !== BIOME.SHALLOW_OCEAN && cell.biome !== BIOME.BEACH) continue;
      evalCell(cell, cell.normal);
    }
    if (best) return best;
    // 2. Global sample fallback (always reachable for memoryless juveniles)
    const step = Math.max(1, Math.floor(this._waterCells.length / 1500));
    for (let i = 0; i < this._waterCells.length; i += step) {
      const cell = this._waterCells[i];
      evalCell(cell, cell.normal);
    }
    return best;
  }

  findNearestMate(animal) {
    const sameLineage = (other) => (other.speciesId ?? other.species) === (animal.speciesId ?? animal.species);
    const compatible = (other) => animal.genome.distanceTo(other.genome) < INCOMPAT_HARD_CUTOFF;
    // Mendelian sexual reproduction — require opposite sex partner.
    const oppositeSex = (other) => other.sex !== animal.sex;

    const cells = this._getNearbyAnimals(animal, 60);
    let best = null, bestDist = Infinity;
    for (const other of cells) {
      if (other === animal || other.isDead) continue;
      if (!sameLineage(other)) continue;
      if (!oppositeSex(other)) continue;
      if (other.reproductionCooldown > 0) continue;
      if (other.fsm.current === 'MATING') continue;
      if (!compatible(other)) continue;
      const dist = animal.surfaceNormal.distanceTo(other.surfaceNormal);
      if (dist < bestDist) { bestDist = dist; best = other; }
    }
    if (best) return best;
    // Wider search
    for (const other of this.animals) {
      if (other === animal || other.isDead || !sameLineage(other)) continue;
      if (!oppositeSex(other)) continue;
      if (other.reproductionCooldown > 0) continue;
      if (!compatible(other)) continue;
      const dist = animal.surfaceNormal.distanceTo(other.surfaceNormal);
      if (dist < bestDist) { bestDist = dist; best = other; }
    }
    return best;
  }

  /**
   * Can `predator` hunt `prey`? Pure trait-based check — no species lists.
   * Allows new species emerging from speciation to be predated naturally.
   * Conditions: not same species, predator is carnivore/omnivore w/ attack power,
   * meat affinity above threshold, offense > prey defense, biome reachable.
   */
  /**
   * Continuous "social/predation tolerance" of `predator` toward `prey`.
   * Returns 0..1 — higher = "I won't predate this individual".
   *
   * Integrates the existing systems into a coherent decision surface:
   *   AFFINITY:
   *     - kinship  ← genome-space distance (same metric as breeding/speciation)
   *     - same speciesId (lineage recognition)
   *     - prey age (parental protection — independent of stress)
   *   INTENT:
   *     - sociality  (social predators tolerate more)
   *   TENSION:
   *     - hunger past desperationThreshold (erodes tolerance)
   *     - local crowding × overpopResponse (territorial aggression)
   *
   * Used probabilistically by findNearestPrey (predator-side targeting).
   * canHuntPrey itself stays deterministic so prey-side fear detection stays stable.
   */
  _predationTolerance(predator, prey) {
    // FAST PATH: cross-species pairs get no protection at all.
    // Wolves don't protect baby rabbits — parental instinct is intra-lineage.
    // Cross-species kinship is always low (distinct gene init ranges) and
    // sameLineage = 0, so the full tolerance would be tiny anyway.
    // Huge perf win since most predator scans hit cross-species candidates.
    if (predator.species !== prey.species) return 0;
    const pg = predator.genome.genes;
    // Affinity components
    const dist        = predator.genome.distanceTo(prey.genome);
    const kinship     = Math.max(0, 1 - dist / 0.35);        // 1 at distance 0, 0 at BREEDING_THRESHOLD
    const sameLineage = (predator.speciesId === prey.speciesId) ? 0.15 : 0;
    // Parental instinct — only kicks in for same-species young (your kin)
    const youngFactor = Math.max(0, 1 - (prey.age ?? 0) / 30);
    // Intent
    const socialityContrib = (pg.sociality ?? 0.5) * 0.25;
    // Tension — hunger past desperation point
    const desperationT = pg.desperationThreshold ?? 75;
    const denom = Math.max(1, 100 - desperationT);
    const hungerStress = Math.max(0, Math.min(1, (predator.hunger - desperationT) / denom));
    // Tension — crowding-driven aggression (uses cached kin neighbour count)
    const crowdTol   = pg.crowdTolerance ?? 10;
    const localKin   = predator._kinNeighborsCount ?? 0;
    const crowdStress = Math.max(0, (localKin / crowdTol) - 1);
    const crowdErosion = (pg.overpopResponse ?? 0) * Math.min(1, crowdStress);
    // Combine
    const base = kinship * 0.5 + sameLineage + socialityContrib;
    let tolerance = base * (1 - hungerStress * 0.5) * (1 - crowdErosion * 0.4);
    // Newborn protection floor — always-on, independent of stress
    tolerance = Math.max(tolerance, youngFactor * 0.7);
    return Math.max(0, Math.min(1, tolerance));
  }

  canHuntPrey(predator, prey) {
    if (!predator || !prey || prey.isDead) return false;
    if (prey === predator) return false;
    // NOTE: the old hard "no same-species hunt" filter has been replaced by the
    // continuous _predationTolerance() check, applied at predator targeting time
    // (see findNearestPrey). canHuntPrey itself stays deterministic so that
    // isPredatorNearby / getFleeDirection don't get flaky for prey detection.
    if (!predator.canHunt) return false;                     // gene-derived hunting capability
    if ((predator.genome.genes.attackDamage ?? 0) <= 0.5) return false;   // need actual offensive bite
    const pg = predator.genome.genes, qg = prey.genome.genes;
    if (pg.meatAffinity < 0.30) return false;                // diet preference threshold
    // Combat power = attackPower × √size; resistance = defense × √size
    const predPower  = pg.attackPower * Math.sqrt(pg.size);
    const preyResist = qg.defense    * Math.sqrt(qg.size);
    if (predPower < preyResist * 0.80) return false;         // need ~equal or better stats
    const cell = this.cells[prey.cellIdx];
    if (cell && !predator.canEnterBiome(cell.biome, cell)) return false;
    // Flight asymmetry: ground/aquatic predators can't catch flying prey
    if (prey.phenotype?.isFlying && !predator.phenotype?.isFlying) return false;
    // PREY SPECIALIZATION (emergent functional response):
    // Each predator has an idealPreyRatio (prey.size / pred.size). Specialists
    // (high preySpecialization) probabilistically reject prey outside their
    // preferred size band. Generalists accept anything. Selection naturally
    // splits species into niches via this mechanism.
    const spec = pg.preySpecialization ?? 0;
    if (spec > 0.05) {
      const ideal = pg.idealPreyRatio ?? 0.5;
      const actualRatio = qg.size / Math.max(0.01, pg.size);
      const mismatch = Math.abs(actualRatio - ideal);
      // Reject with probability proportional to specialization × mismatch
      if (Math.random() < spec * mismatch * 1.5) return false;
    }
    return true;
  }

  _isReachable(predator, preyAnimal) {
    const cell = this.cells[preyAnimal.cellIdx];
    if (!cell) return false;
    return predator.canEnterBiome
      ? predator.canEnterBiome(cell.biome, cell)
      : predator.config.preferredBiomes.includes(cell.biome);
  }

  findNearestPrey(animal) {
    if (animal.derivedDiet === 'HERBIVORE') return null;
    const sn = animal.surfaceNormal;
    const useBias = USE_MEMORY_BIAS && animal.memory?.size() > 0 && !_shouldExplore(animal);

    const tryRadius = (radiusCells) => {
      const indices = getNearbyCellIndices(animal.cellIdx, radiusCells);
      let local = null, bestScore = -Infinity;
      for (const idx of indices) {
        if (idx < 0 || idx >= this.cells.length) continue;
        for (const other of this.cells[idx].animals) {
          if (!this.canHuntPrey(animal, other)) continue;
          // Predator-side tolerance roll — kin / pack mates / newborns get protection.
          // Random per-call: a predator may skip a kin in one scan, target them in
          // the next if stress rises (hunger increased). Probabilistic mercy.
          const tol = this._predationTolerance(animal, other);
          if (Math.random() < tol) continue;
          const d = sn.distanceTo(other.surfaceNormal);
          let score = -d;
          if (useBias && other.cellIdx >= 0) {
            const zCell = this.cells[other.cellIdx];
            if (zCell) {
              const zId = zCell.zoneId;
              score += animal.memory.effectiveScore(zId, 'preyScore')   * 0.40
                    -  animal.memory.effectiveScore(zId, 'rivalScore')  * 0.30
                    +  animal.memory.effectiveScore(zId, 'safetyScore') * 0.20;
            }
          }
          if (score > bestScore) { bestScore = score; local = other; }
        }
      }
      return local;
    };

    for (const r of [8, 20, 45, 90]) {
      const found = tryRadius(r);
      if (found) return found;
    }
    // Global fallback (rare — only when truly isolated)
    let best = null, bestDist = Infinity;
    for (const other of this.animals) {
      if (!this.canHuntPrey(animal, other)) continue;
      const tol = this._predationTolerance(animal, other);
      if (Math.random() < tol) continue;
      const d = sn.distanceTo(other.surfaceNormal);
      if (d < bestDist) { bestDist = d; best = other; }
    }
    return best;
  }

  hasPrey(animal) {
    if (!animal.canHunt) return false;
    for (const other of this.animals) {
      if (this.canHuntPrey(animal, other)) return true;
    }
    return false;
  }

  /**
   * Cached scan: each animal stores its nearest reachable prey's arc distance
   * for 4 ticks (matches the predator-side stagger). hasPreyNearby() then
   * becomes a single number comparison against the radius, regardless of how
   * many FSM transitions ask for it with different radii. This was the single
   * biggest hot-path saving in the tick loop: WANDERING evaluates 5-6 different
   * prey-radius transitions per animal-tick, each previously triggering a full
   * cell-ring + canHuntPrey scan.
   */
  nearestPreyArc(animal) {
    if (!animal.canHunt) return Infinity;
    if (this._tickCount - (animal._preyTick ?? -99) < 5) return animal._preyArc;
    const SCAN = 140;   // widest prey-radius transition (130 × max perception ≈ 165) + margin
    const cellArcLen = (2 * Math.PI * PLANET_RADIUS) / (4 * GRID_SIZE);
    const radiusCells = Math.ceil(SCAN / cellArcLen) + 1;
    const indices = getNearbyCellIndices(animal.cellIdx, radiusCells);
    let bestDot = -1;
    for (const idx of indices) {
      if (idx < 0 || idx >= this.cells.length) continue;
      for (const other of this.cells[idx].animals) {
        if (other === animal || other.isDead) continue;
        if (!this.canHuntPrey(animal, other)) continue;
        const d = animal.surfaceNormal.dot(other.surfaceNormal);
        if (d > bestDot) bestDot = d;
      }
    }
    const arc = bestDot < 0 ? Infinity : Math.acos(Math.min(1, bestDot)) * PLANET_RADIUS;
    animal._preyTick = this._tickCount;
    animal._preyArc  = arc;
    return arc;
  }

  hasPreyNearby(animal, radiusUnits = 80) {
    return this.nearestPreyArc(animal) <= radiusUnits;
  }

  getFleeDirection(animal) {
    // Flee away from nearest creature that could hunt us (gene-based)
    let closestPred = null, closestDist = Infinity;
    const cellArcLen = (2 * Math.PI * PLANET_RADIUS) / (4 * GRID_SIZE);
    const radiusCells = Math.ceil(40 / cellArcLen) + 1;
    const indices = getNearbyCellIndices(animal.cellIdx, radiusCells);
    for (const idx of indices) {
      if (idx < 0 || idx >= this.cells.length) continue;
      for (const other of this.cells[idx].animals) {
        if (other === animal || other.isDead) continue;
        if (!this.canHuntPrey(other, animal)) continue;
        const dist = animal.surfaceNormal.distanceTo(other.surfaceNormal);
        if (dist < closestDist) { closestDist = dist; closestPred = other; }
      }
    }
    if (!closestPred) return new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    const away = animal.surfaceNormal.clone().sub(closestPred.surfaceNormal).normalize();
    // Project onto tangent plane
    const dot = away.dot(animal.surfaceNormal);
    away.addScaledVector(animal.surfaceNormal, -dot).normalize();
    return away;
  }

  spawnOffspring(parent, mate = null, opts = {}) {
    if (!this._speciesFactories) return;
    const stressed = !!opts.stressed;
    const factory = this._speciesFactories[parent.species];
    if (!factory) return;

    // Reproductive isolation — gate on gene-space distance.
    if (mate && mate.genome) {
      const d = parent.genome.distanceTo(mate.genome);
      if (d >= BREEDING_THRESHOLD) return;            // too distant: infertile
      const fert = fertilityFromDistance(d);
      if (Math.random() > fert) return;               // partial sterility
    }

    // FERTILITY SUPPRESSION (Allee inverse, emergent density control):
    // Local conspecific density beyond the parent's tolerance reduces breeding success.
    // Animals with high fertilitySuppression gene self-cap their population growth
    // when crowded — naturally bounding overshoot without external rules.
    const suppression = parent.genome.genes.fertilitySuppression ?? 0;
    if (suppression > 0.05 && parent.cellIdx >= 0) {
      // Count same-species neighbours in the parent's cell + immediate ring
      const neighborIndices = getNearbyCellIndices(parent.cellIdx, 2);
      let neighbors = 0;
      const sid = parent.speciesId ?? parent.species;
      for (const idx of neighborIndices) {
        if (idx < 0 || idx >= this.cells.length) continue;
        for (const a of this.cells[idx].animals) {
          if (a === parent || a.isDead) continue;
          if ((a.speciesId ?? a.species) === sid) neighbors++;
        }
      }
      const tol = parent.genome.genes.crowdTolerance ?? 10;
      const overshoot = Math.max(0, (neighbors / tol) - 1);
      const successProb = 1 / (1 + suppression * overshoot * 2);
      if (Math.random() > successProb) return;
    }

    // Genetic inheritance: parent state passed for stress-mutation; distance for heterosis.
    const parentAState = { hp: parent.hp, maxHp: parent.maxHp, hunger: parent.hunger };
    const parentBState = mate ? { hp: mate.hp, maxHp: mate.maxHp, hunger: mate.hunger } : parentAState;
    const breedContext = { parentAState, parentBState };
    const mRate     = this.evolutionConfig.mutationRate;
    const mStrength = this.evolutionConfig.mutationStrength;
    const childGenome = (mate && mate.genome)
      ? Genome.breed(parent.genome, mate.genome, mRate, mStrength, breedContext)
      : Genome.breed(parent.genome, parent.genome, mRate * 1.25, mStrength * 1.05, breedContext);

    // Find a spawn position the parent could itself occupy (gene-driven biome check)
    let childNormal = null;
    for (let tries = 0; tries < 12; tries++) {
      const off = new THREE.Vector3(
        (Math.random() - 0.5) * 0.08,
        (Math.random() - 0.5) * 0.08,
        (Math.random() - 0.5) * 0.08,
      );
      const candidate = parent.surfaceNormal.clone().add(off).normalize();
      const cell = this.cells[worldPosToCell(candidate)];
      if (cell && parent.canEnterBiome(cell.biome)) { childNormal = candidate; break; }
    }
    if (!childNormal) childNormal = parent.surfaceNormal.clone(); // fallback: spawn on parent
    const child = factory(childNormal, childGenome);
    // Newborn state — born vulnerable: needs to grow, eat, and survive the
    // full reproductive cooldown before it can itself breed. Prevents
    // instant-reproduction cascades that produce population explosions.
    // Stress-bred offspring (conceived outside parent's comfort zone) are
    // born even weaker and start with reduced HP — climate stress is real.
    if (stressed) {
      child.energy    = 25;
      child.hydration = 40;
      child.hunger    = 50;
      child.hp        = child.maxHp * 0.6;
    } else {
      child.energy    = 40;
      child.hydration = 55;
      child.hunger    = 30;
    }
    child.age       = 0;
    child.reproductionCooldown = child.repCooldown;   // full wait, not the constructor's random
    child.generation = Math.max(parent.generation, mate?.generation ?? 0) + 1;
    child.parentIds  = [parent.id, mate?.id].filter(x => x !== undefined);

    // Lineage inheritance — child belongs to parent's speciesId (step 3 may diverge later)
    child.speciesId       = parent.speciesId ?? parent.species;
    child.parentSpeciesId = parent.parentSpeciesId ?? null;
    child.lineageDepth    = (parent.lineageDepth ?? 0) + 1;

    parent.offspringCount++;
    if (mate) mate.offspringCount++;

    this.addAnimal(child);
    this._emit('birth', { child, parent, mate, stressed });
  }

  killAnimal(animal, killer = null) {
    animal.isDead = true;
    animal._deathCause = 'PREDATION';
    animal._killer = killer;
    const carcass = this.spawnCarcass(animal);
    if (killer) this._emit('predation', { prey: animal, killer });
    return carcass;
  }

  spawnCarcass(animal) {
    const food = CARCASS_FOOD_BY_SPECIES[animal.species] ?? 50;
    const carcass = new Carcass(animal.species, animal.surfaceNormal, food, PLANET_RADIUS);
    carcass.cellIdx = worldPosToCell(animal.surfaceNormal);
    this.carcasses.push(carcass);
    return carcass;
  }

  findNearestCarcass(animal, maxArcUnits = 80) {
    let best = null, bestDist = Infinity;
    for (const c of this.carcasses) {
      if (c.remainingFood <= 0.5) continue;
      // Skip carcasses in biomes the animal can't physically enter
      const cell = this.cells[c.cellIdx];
      if (cell && animal.canEnterBiome && !animal.canEnterBiome(cell.biome, cell)) continue;
      const dist = animal.surfaceNormal.distanceTo(c.surfaceNormal);
      if (dist < bestDist) { bestDist = dist; best = c; }
    }
    if (!best) return null;
    // Reject if too far (arc length filter)
    const dot = Math.min(1, animal.surfaceNormal.dot(best.surfaceNormal));
    const arcDist = Math.acos(dot) * PLANET_RADIUS;
    if (arcDist > maxArcUnits) return null;
    return best;
  }

  findCompetitorsAtCarcass(carcass, excludeAnimal, range = 8) {
    const cellArcLen = (2 * Math.PI * PLANET_RADIUS) / (4 * GRID_SIZE);
    const radiusCells = Math.ceil(range / cellArcLen) + 1;
    const indices = getNearbyCellIndices(carcass.cellIdx, radiusCells);
    const result = [];
    for (const idx of indices) {
      if (idx < 0 || idx >= this.cells.length) continue;
      for (const a of this.cells[idx].animals) {
        if (a === excludeAnimal || a.isDead) continue;
        if (!a.canHunt) continue;   // only hunters compete over carcasses
        if (this.isNear(a, carcass.surfaceNormal, range)) result.push(a);
      }
    }
    return result;
  }

  findNearbyPredator(animal, range = 8) {
    const cellArcLen = (2 * Math.PI * PLANET_RADIUS) / (4 * GRID_SIZE);
    const indices = getNearbyCellIndices(animal.cellIdx, Math.ceil(range / cellArcLen) + 1);
    for (const idx of indices) {
      if (idx < 0 || idx >= this.cells.length) continue;
      for (const other of this.cells[idx].animals) {
        if (other === animal || other.isDead) continue;
        if (!other.canHunt) continue;
        if (this.isNear(animal, other.surfaceNormal, range)) return other;
      }
    }
    return null;
  }

  // Area-of-effect grazing: target cell gets full bite, 4 same-category neighbors get a partial bite.
  // Tracks consumer for food-web telemetry — emits 'consumption' with foodType ∈ {grass,tree,algae}.
  consumeGrass(centerCell, amount, consumer = null) {
    if (!centerCell) return;
    const before = centerCell.grassAmount ?? 0;
    const taken  = Math.min(before, amount);
    centerCell.grassAmount = before - taken;
    const N = GRID_SIZE;
    const centerIsWater = centerCell.biome === BIOME.SHALLOW_OCEAN || centerCell.biome === BIOME.DEEP_OCEAN;
    let neighborTaken = 0;
    for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
      const nr = centerCell.row + dr, nc = centerCell.col + dc;
      if (nr < 0 || nr >= N || nc < 0 || nc >= N) continue;
      const n = this.cells[centerCell.face * N * N + nr * N + nc];
      if (!n) continue;
      const nIsWater = n.biome === BIOME.SHALLOW_OCEAN || n.biome === BIOME.DEEP_OCEAN;
      if (nIsWater !== centerIsWater) continue;
      const nb = n.grassAmount ?? 0;
      const nTaken = Math.min(nb, amount * 0.45);
      n.grassAmount = nb - nTaken;
      neighborTaken += nTaken;
    }
    if (consumer) {
      this._emit('consumption', {
        consumer,
        foodType: plantTypeOf(centerCell.biome) ?? 'grass',
        amount:   taken + neighborTaken,
        biome:    centerCell.biome,
      });
    }
  }

  // Carcass consumption helper — applies the bite + emits 'consumption' for the food web.
  consumeCarcass(consumer, carcass, amount) {
    if (!carcass || carcass.remainingFood <= 0) return 0;
    const taken = Math.min(amount, carcass.remainingFood);
    carcass.remainingFood -= taken;
    const cell = this.cells[carcass.cellIdx];
    this._emit('consumption', {
      consumer,
      foodType: 'carcass',
      amount:   taken,
      biome:    cell?.biome ?? null,
      preySpecies: carcass.species,
    });
    return taken;
  }

  // --- Helpers ---

  _getNearbyAnimals(animal, radiusCells) {
    const indices = getNearbyCellIndices(animal.cellIdx, radiusCells);
    const result = [];
    for (const idx of indices) {
      if (idx >= 0 && idx < this.cells.length) {
        for (const a of this.cells[idx].animals) {
          if (!a.isDead) result.push(a);
        }
      }
    }
    return result;
  }

  _randomPreferredNormal(speciesName) {
    const pool = this._prefCellsFor(speciesName);
    if (!pool.length) return randomSurfaceNormal();
    const cell = pool[Math.floor(Math.random() * pool.length)];
    return cell.normal.clone();
  }

  _prefCellsFor(speciesName) {
    if (this._prefCells[speciesName]) return this._prefCells[speciesName];
    const factory = this._speciesFactories?.[speciesName];
    if (!factory) return [];
    // Create a dummy to read config
    const dummy = factory(new THREE.Vector3(0, 1, 0));
    dummy.isDead = true;
    const biomes = new Set(dummy.config.preferredBiomes);
    this._prefCells[speciesName] = this.cells.filter(c => biomes.has(c.biome));
    return this._prefCells[speciesName];
  }
}
