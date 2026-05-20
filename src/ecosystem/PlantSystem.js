import * as THREE from 'three';
import { BIOME, GRID_SIZE, PLANET_RADIUS, CELL_ARC_LENGTH, plantTypeOf } from '../constants.js';
import { worldPosToCell } from '../planet/PlanetGeometry.js';
import { getTangentFrame } from './Animal.js';

const PLANT_BIOMES = new Set([
  BIOME.PLAINS, BIOME.FOREST, BIOME.HILLS,
  BIOME.SHALLOW_OCEAN, BIOME.DEEP_OCEAN,
]);   // BEACH excluded — sand is barren

// ─── Local growth + adjacent spread (legacy mechanism, still active) ───
const SELF_GROW_RATE   = 0.065;  // boosted respawn to support larger ecosystem
const SPREAD_THRESHOLD = 0.50;   // easier to seed empty cells (colonization-friendly)
const SPREAD_RATE      = 0.35;   // rapid colonization of barren areas

// ─── Long-range spore dispersal (handles trans-barrier colonization) ───
// Every SPORE_INTERVAL_S, each mature plant cell releases ONE spore in a random
// 360° direction, traveling SPORE_DIST_MIN..SPORE_DIST_MAX cells along the sphere
// surface. If it lands on a biome compatible with the source's plant type AND the
// target cell is bare, a seed germinates SPORE_GERMINATION_S later.
const SPORE_INTERVAL_S        = 100;     // each cell releases every 100s
const SPORE_GERMINATION_S     = 100;     // delay from landing to first sprout
const SPORE_DIST_MIN_CELLS    = 2;       // shortest hop
const SPORE_DIST_MAX_CELLS    = 150;     // furthest hop (can cross most barriers)
const SPORE_RELEASE_THRESHOLD = 0.30;    // only cells above this grassAmount release
const SPORE_TARGET_THRESHOLD  = 0.05;    // only seed cells essentially bare
const SPORE_INITIAL_AMOUNT    = 0.10;    // grassAmount at germination

// Scratch vectors reused per spore to avoid GC churn
const _dir = new THREE.Vector3();
const _tgt = new THREE.Vector3();

export class PlantSystem {
  constructor(cells) {
    this.cells = cells;
    this.plantCells = cells.filter(c => PLANT_BIOMES.has(c.biome));
    this._accum = 0;
    this._tickInterval = 1.2;   // ~1 Hz — plants are slow, no need for faster polling

    // Sim-time tracker (independent of dt aggregation above) for spore scheduling
    this._simTime = 0;

    // Round-robin cursor over plantCells — each cell gets visited once per SPORE_INTERVAL_S
    // on average. Spreads the cost of a release across many small ticks instead of one
    // expensive burst every 100s (which would freeze the sim at 270k cells × ~10µs each).
    this._sporeCursor = 0;

    // Pending spore germinations: [{ cellIdx, germinateAt }, …]
    // Kept sorted-ish by germinateAt (push at end, scan from front).
    this._pendingSpores = [];

    // Precompute same-type neighbors (4-connected, within same cube face)
    // Plant types don't cross: grass doesn't seed tree biome, trees don't seed water.
    this._neighbors = new Map();
    const N = GRID_SIZE;
    for (const cell of this.plantCells) {
      const cellType = plantTypeOf(cell.biome);
      const list = [];
      for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        const nr = cell.row + dr, nc = cell.col + dc;
        if (nr < 0 || nr >= N || nc < 0 || nc >= N) continue;
        const n = cells[cell.face * N * N + nr * N + nc];
        if (!n || !PLANT_BIOMES.has(n.biome)) continue;
        if (plantTypeOf(n.biome) !== cellType) continue;
        list.push(n);
      }
      this._neighbors.set(cell.idx, list);
    }
  }

  tick(dt) {
    this._simTime += dt;
    this._processPendingSpores();
    this._releaseSporeBatch(dt);

    this._accum += dt;
    if (this._accum < this._tickInterval) return;
    const effectiveDt = this._accum;   // accumulate elapsed time so growth rates stay the same
    this._accum = 0;
    for (const cell of this.plantCells) {
      if (cell.frozen) {
        // Snow/ice kills vegetation actively — decay toward 0 (recovers when thawed)
        if (cell.grassAmount > 0) {
          cell.grassAmount = Math.max(0, cell.grassAmount - 0.12 * effectiveDt);
        }
        continue;
      }
      const current = cell.grassAmount;
      if (current >= 0.95) continue;       // effectively capped — skip math (logistic growth is negligible here)
      if (current > 0.01) {
        // Logistic-style growth: faster mid-range, slows near cap
        const grow = SELF_GROW_RATE * current * (1 - current);
        cell.grassAmount = Math.min(1.0, current + grow * effectiveDt);
      } else {
        // Empty cell: only seeds from a productive neighbor
        const neighbors = this._neighbors.get(cell.idx) || [];
        let maxNbr = 0;
        for (const n of neighbors) {
          if (n.grassAmount > maxNbr) maxNbr = n.grassAmount;
        }
        if (maxNbr > SPREAD_THRESHOLD) {
          cell.grassAmount = Math.min(0.15, SPREAD_RATE * (maxNbr - SPREAD_THRESHOLD) * effectiveDt);
        }
      }
    }
  }

  /**
   * Round-robin spore release: each call advances a cursor through plantCells and
   * processes a batch sized so every cell is visited once per SPORE_INTERVAL_S
   * on average. Mature cells (grassAmount > SPORE_RELEASE_THRESHOLD) launch one
   * spore in a random 360° direction at a random 2..150-cell distance.
   *
   * Spreading the work this way turns a 100s burst (which would freeze the sim
   * for ~hundreds of ms with 270k plant cells) into ~270 cells / 100ms tick.
   */
  _releaseSporeBatch(dt) {
    const N = this.plantCells.length;
    if (N === 0) return;
    // Cells to process this tick so the full pass completes in SPORE_INTERVAL_S
    const batch = Math.max(1, Math.ceil(N * dt / SPORE_INTERVAL_S));

    for (let i = 0; i < batch; i++) {
      const cell = this.plantCells[this._sporeCursor];
      this._sporeCursor = (this._sporeCursor + 1) % N;
      this._tryReleaseFrom(cell);
    }
  }

  _tryReleaseFrom(cell) {
    if (cell.frozen) return;
    if ((cell.grassAmount ?? 0) < SPORE_RELEASE_THRESHOLD) return;
    const sourceType = plantTypeOf(cell.biome);
    if (!sourceType) return;

    // Random tangent direction on the sphere
    const { tx, tz } = getTangentFrame(cell.normal);
    const angle = Math.random() * Math.PI * 2;
    _dir.copy(tx).multiplyScalar(Math.cos(angle))
                 .addScaledVector(tz, Math.sin(angle));

    // Random distance in cell units → angular travel along great circle
    const distCells = SPORE_DIST_MIN_CELLS +
                      Math.random() * (SPORE_DIST_MAX_CELLS - SPORE_DIST_MIN_CELLS);
    const arcWorld  = distCells * CELL_ARC_LENGTH;
    const arcAngle  = arcWorld / PLANET_RADIUS;     // radians on unit sphere

    // Spherical geodesic: target = cos(θ)·n + sin(θ)·dir (dir tangent at n)
    _tgt.copy(cell.normal).multiplyScalar(Math.cos(arcAngle))
                          .addScaledVector(_dir, Math.sin(arcAngle))
                          .normalize();

    const targetIdx = worldPosToCell(_tgt);
    const target    = this.cells[targetIdx];
    if (!target) return;
    if (plantTypeOf(target.biome) !== sourceType) return;     // incompatible biome
    if (target.frozen) return;                                 // dead zone
    if ((target.grassAmount ?? 0) > SPORE_TARGET_THRESHOLD) return;  // already growing

    this._pendingSpores.push({
      cellIdx: targetIdx,
      germinateAt: this._simTime + SPORE_GERMINATION_S,
    });
  }

  /** Fire any pending germinations whose germinateAt time has elapsed. */
  _processPendingSpores() {
    if (this._pendingSpores.length === 0) return;
    // The list is roughly ordered by insertion time, which is also roughly by germinateAt
    // (all spores from one release share germinateAt). Walk and drop matured entries.
    let writeIdx = 0;
    for (let i = 0; i < this._pendingSpores.length; i++) {
      const entry = this._pendingSpores[i];
      if (entry.germinateAt > this._simTime) {
        this._pendingSpores[writeIdx++] = entry;        // keep
        continue;
      }
      const cell = this.cells[entry.cellIdx];
      if (!cell) continue;
      // Only sprout if still bare and unfrozen — the cell may have grown via
      // neighbour spread in the meantime, in which case the spore is wasted.
      if (cell.frozen) continue;
      if ((cell.grassAmount ?? 0) > SPORE_TARGET_THRESHOLD) continue;
      cell.grassAmount = Math.max(cell.grassAmount ?? 0, SPORE_INITIAL_AMOUNT);
    }
    this._pendingSpores.length = writeIdx;
  }
}
