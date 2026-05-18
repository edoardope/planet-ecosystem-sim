import { GRID_SIZE } from '../constants.js';

/**
 * AnimalMemory — gene-driven spatial memory layer per individual animal.
 *
 * Each animal builds an internal map of ~384 planetary "zones" (8×8 sub-grid per face).
 * For each known zone, tracks expected values (EMA semantics, NOT cumulative counters):
 *   safetyScore, foodScore, waterScore, preyScore, rivalScore, familiarity.
 *
 * The `adaptivity` gene controls how fast scores update and decay.
 * `familiarity` is INDEPENDENT of adaptivity — animals with low adaptivity can still
 * know their territory well, they just don't change their opinion fast.
 *
 * All updates are throttled at the call sites (drink/eat/sleep onExit, kill, hp loss, etc.).
 * No global scans here; just Map ops + a small batch decay every ~10s.
 */

export const ZONE_DIVS_PER_FACE = 8;
const ZONES_PER_FACE = ZONE_DIVS_PER_FACE * ZONE_DIVS_PER_FACE;     // 64
const CELLS_PER_ZONE_SIDE = GRID_SIZE / ZONE_DIVS_PER_FACE;          // 8 when GRID_SIZE=64

const BASE_LEARNING = 0.15;
const BASE_DECAY    = 0.02;
const MAX_ZONES     = 18;
const DECAY_THROTTLE_S = 10;

/** Map a planet cell → coarse zone id (0..383). */
export function zoneIdFromCell(cell) {
  const subRow = Math.floor(cell.row / CELLS_PER_ZONE_SIDE);
  const subCol = Math.floor(cell.col / CELLS_PER_ZONE_SIDE);
  return cell.face * ZONES_PER_FACE + subRow * ZONE_DIVS_PER_FACE + subCol;
}

function newZoneEntry(simTime) {
  return {
    safetyScore: 0,
    foodScore:   0,
    waterScore:  0,
    preyScore:   0,
    rivalScore:  0,
    familiarity: 0,
    lastUpdate:  simTime,
    lastVisit:   simTime,
  };
}

export class AnimalMemory {
  constructor(adaptivity = 0.3) {
    this.adaptivity = adaptivity;
    this.zones      = new Map();
    this.maxZones   = MAX_ZONES;
    this._lastDecay = 0;
    // Tracks "time spent in current zone without negative events" for slow safety+
    this._currentZone   = null;
    this._zoneEntryTime = 0;
    this._eventInZone   = false;
    // Cache for rates so we don't recompute per call
    this._learningRate  = BASE_LEARNING * (0.25 + adaptivity * 0.75);
    this._decayRate     = BASE_DECAY    * (0.40 + adaptivity * 0.60);
  }

  // Visit-tracking — called from Animal each tick when its cell changes
  noteVisit(zoneId, simTime) {
    if (zoneId !== this._currentZone) {
      this._currentZone   = zoneId;
      this._zoneEntryTime = simTime;
      this._eventInZone   = false;
    }
    const z = this.zones.get(zoneId);
    if (z) z.lastVisit = simTime;
  }

  // Time spent in current zone since entry
  timeInCurrentZone(simTime) {
    return simTime - this._zoneEntryTime;
  }

  _getOrCreate(zoneId, simTime) {
    let z = this.zones.get(zoneId);
    if (!z) {
      z = newZoneEntry(simTime);
      this.zones.set(zoneId, z);
    }
    return z;
  }

  /**
   * EMA update toward `target`. severity in [0,1] scales the learning rate.
   * `key` is one of: safetyScore | foodScore | waterScore | preyScore | rivalScore.
   * Asymmetric for safety: negative shifts ~2× faster than positive.
   */
  update(zoneId, key, target, simTime, severity = 1) {
    const z = this._getOrCreate(zoneId, simTime);
    let rate = this._learningRate * severity;
    if (rate < 0) rate = 0; else if (rate > 1) rate = 1;
    if (key === 'safetyScore') {
      rate *= (target < z[key] ? 2.0 : 0.5);
    }
    z[key] = z[key] + (target - z[key]) * rate;
    // Familiarity grows with direct experience, independent of adaptivity
    z.familiarity = Math.min(1, z.familiarity + 0.05);
    z.lastUpdate = simTime;
    // Track event-in-current-zone for the slow safety+ accumulator
    if (zoneId === this._currentZone && (key === 'safetyScore' && target < 0
        || key === 'rivalScore' && target > 0)) {
      this._eventInZone = true;
    }
  }

  /**
   * Periodic decay (call from Animal.tick). Self-throttled to every 10s sim.
   * Also performs LRU eviction by combined recency × familiarity utility.
   */
  decay(simTime) {
    if (simTime - this._lastDecay < DECAY_THROTTLE_S) return;
    const dt = simTime - this._lastDecay;
    this._lastDecay = simTime;
    const factor      = 1 - this._decayRate * dt;
    const famFactor   = 1 - this._decayRate * dt * 0.3;   // familiarity decays slower
    for (const z of this.zones.values()) {
      z.safetyScore *= factor;
      z.foodScore   *= factor;
      z.waterScore  *= factor;
      z.preyScore   *= factor;
      z.rivalScore  *= factor;
      z.familiarity *= famFactor;
    }
    // LRU eviction by utility = recency*0.4 + familiarity*0.6
    while (this.zones.size > this.maxZones) {
      let worstId = null, worstUtil = Infinity;
      for (const [id, z] of this.zones) {
        const recency = 1 / (1 + Math.max(0, simTime - z.lastUpdate) / 60);
        const util    = recency * 0.4 + z.familiarity * 0.6;
        if (util < worstUtil) { worstUtil = util; worstId = id; }
      }
      this.zones.delete(worstId);
    }
  }

  /**
   * Effective score for decision biasing.
   * Unknown zones: opportunity scores (food/water/prey) → 0.15 (encourages exploration),
   * safety/rival → 0 (neutral, don't lie about danger).
   * Known zones: raw score scaled by 0.3 + 0.7*familiarity (single-visit barely counts).
   */
  effectiveScore(zoneId, key) {
    const z = this.zones.get(zoneId);
    if (!z) {
      return (key === 'foodScore' || key === 'waterScore' || key === 'preyScore') ? 0.15 : 0;
    }
    return z[key] * (0.3 + z.familiarity * 0.7);
  }

  /** Convenience accessors used by UI / debug */
  topZoneBy(key) {
    let best = null, bestVal = -Infinity;
    for (const [id, z] of this.zones) {
      const v = z[key] * (0.3 + z.familiarity * 0.7);
      if (v > bestVal) { bestVal = v; best = { id, zone: z, weighted: v }; }
    }
    return best;
  }
  worstZoneBy(key) {
    let worst = null, worstVal = Infinity;
    for (const [id, z] of this.zones) {
      const v = z[key] * (0.3 + z.familiarity * 0.7);
      if (v < worstVal) { worstVal = v; worst = { id, zone: z, weighted: v }; }
    }
    return worst;
  }
  size() { return this.zones.size; }
}
